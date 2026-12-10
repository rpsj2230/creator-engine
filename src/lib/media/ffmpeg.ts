// Builds the FFmpeg argument list that assembles one post into a vertical MP4:
// each scene's clip or image is scaled to cover and cropped to the 9:16 frame
// (a carousel slide is shown whole instead, over a blurred copy of itself),
// still images get a gentle Ken Burns zoom, the caption is burned in from a text
// file (so no escaping can break it), scenes are joined with short cross-dissolves
// (duration-compensated so audio never desyncs), the brand watermark is overlaid,
// the loudness-normalized voiceover is muxed in over an optional music bed, and a
// soft fade opens and closes the video. Pure and tested: the worker supplies local
// file paths and runs the args, but the graph is built and checked here.
import { CAPTION_SCRIM } from "./captions";
import { PACE, punchZoomExpr, sceneChanges, sceneShots } from "./pace";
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
  // A font with Hindi (Devanagari) letters, used for any caption that has
  // them. The usual caption font has none, and would draw empty boxes.
  fontPathDevanagari?: string;
  // A subtitle file with the animated captions for the whole video. When
  // given, it replaces the per-scene caption files, and a dark band is laid
  // behind the words so they read on any picture.
  captionsAssPath?: string | null;
  // The folder holding the caption fonts, so they need not be installed.
  captionFontsDir?: string | null;
  // The owner as presenter (spec.presenter), lip-synced: the full-screen
  // hook, from the video's start, and the round close-up, already cut to the
  // circle's size, from spec.presenter.circleStart to the end. Either may be
  // left out; that part is then left out of the video.
  presenterHookPath?: string | null;
  presenterCirclePath?: string | null;
  outPath: string;
};

const TRANSITION = 0.3; // cross-dissolve length, seconds
const FADE = 0.4; // open/close fade, seconds
const MUSIC_VOLUME = 0.12;
const MUSIC_FADE_IN = 0.8; // seconds
const MUSIC_FADE_OUT = 1.5; // seconds
const MUSIC_TAIL = 5; // seconds of bed kept beyond the video, never heard
// loudnorm works at 192 kHz internally and would hand that rate on; every
// stream is brought to one standard format before mixing and encoding.
const AUDIO_RATE = 48000;
const AUDIO_FORMAT = `aresample=${AUDIO_RATE},aformat=sample_fmts=fltp:channel_layouts=stereo`;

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
  // Faster editing (pace.ts): shorter shots, punch-ins, whooshes, a quick push.
  const pace = spec.pace ?? null;
  const cutsOn = Boolean(pace?.cuts);
  const maxShot = W > H ? PACE.maxShotWide : PACE.maxShot;
  const t = transitionsOn ? (pace ? PACE.transitionSeconds : TRANSITION) : 0;
  const transitionType = pace ? PACE.transition : "fade";
  const captionFont = files.fontPathBold || files.fontPath;

  // Music sits far under a voice; with no voice at all (a montage) it is the sound.
  const musicVolume = Math.min(1, Math.max(0.02, spec.musicVolume ?? MUSIC_VOLUME));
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
    // A slide is shown whole, so its words are never cut off or zoomed past.
    const contain = hasMedia && scene.fit === "contain";
    const kenBurns = hasMedia && kind === "image" && motionOn && !contain;

    const pre = `s${i}pre`;
    // Shorter cuts: a footage or picture scene (not a slide, board or
    // whiteboard) is cut into shots joined by hard cuts.
    const shots = cutsOn && hasMedia && !contain && !scene.bare && (kind === "image" || kind === "video") ? sceneShots(a, { maxShot, kind, mediaSeconds: scene.mediaSeconds }) : [{ offset: 0, seconds: a, zoom: 1, drift: 1 as const }];

    if (!hasMedia) {
      inputArgs.push("-f", "lavfi", "-t", String(a), "-i", `color=c=${ffColor(spec.backgroundColor)}:s=${W}x${H}:r=${fps}`);
    } else if (contain) {
      if (kind === "video") inputArgs.push("-t", String(a), "-i", path as string);
      else inputArgs.push("-loop", "1", "-t", String(a), "-i", path as string);
    }
    if (!hasMedia || contain) {
      const idx = inputIndex++;
      if (contain) {
        // The whole slide in the middle, over a softly blurred, darkened,
        // enlarged copy of itself that fills the rest of the frame. The blur is
        // made small and scaled up, which is quick. The slide keeps the colours
        // it was drawn in (no grade or sharpening).
        const bw = Math.max(2, Math.round(W / 8 / 2) * 2);
        const bh = Math.max(2, Math.round(H / 8 / 2) * 2);
        filters.push(
          `[${idx}:v]setsar=1,split=2[s${i}fg0][s${i}bg0]`,
          `[s${i}bg0]scale=${bw}:${bh}:force_original_aspect_ratio=increase,crop=${bw}:${bh},boxblur=8:2,eq=brightness=-0.12:saturation=0.9,scale=${W}:${H},setsar=1[s${i}bg]`,
          `[s${i}fg0]scale=${W}:${H}:force_original_aspect_ratio=decrease,setsar=1[s${i}fg]`,
          `[s${i}bg][s${i}fg]overlay=(W-w)/2:(H-h)/2,fps=${fps},format=yuv420p,trim=duration=${a},setpts=PTS-STARTPTS[${pre}]`,
        );
      } else {
        filters.push(`[${idx}:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,fps=${fps},format=yuv420p,trim=duration=${a},setpts=PTS-STARTPTS[${pre}]`);
      }
    } else {
      const shotLabels: string[] = [];
      shots.forEach((shot, j) => {
        const len = shot.seconds;
        if (kind === "image") {
          // Ken Burns reads a single frame (no -t) and lets zoompan generate motion.
          if (kenBurns) inputArgs.push("-loop", "1", "-i", path as string);
          else inputArgs.push("-loop", "1", "-t", String(len), "-i", path as string);
        } else {
          if (shot.offset > 0) inputArgs.push("-ss", shot.offset.toFixed(3));
          inputArgs.push("-t", String(len), "-i", path as string);
        }
        const idx = inputIndex++;
        const chain = [`scale=${W}:${H}:force_original_aspect_ratio=increase`, `crop=${W}:${H}`, `setsar=1`];
        if (!kenBurns) chain.push(`fps=${fps}`); // zoompan sets fps itself
        chain.push(`format=yuv420p`);
        if (enhance) chain.push("eq=contrast=1.06:saturation=1.12:brightness=0.02", "unsharp=5:5:0.4:5:5:0.0");
        if (kenBurns) {
          const frames = Math.max(1, Math.round(len * fps));
          if (shots.length === 1) {
            const step = (0.1 / frames).toFixed(6); // ~10% zoom across the scene
            chain.push(`zoompan=z='min(zoom+${step},1.10)':d=${frames}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${W}x${H}:fps=${fps}`);
          } else {
            // Each shot its own move: in from the full picture, or out from a
            // closer framing, drifting left or right.
            const from = shot.zoom > 1 ? 1.14 : 1;
            const dir = shot.zoom > 1 ? -1 : 1;
            const z = `${from}${dir > 0 ? "+" : "-"}0.07*on/${frames}`;
            const x = `(iw-iw/zoom)/2*(1${shot.drift > 0 ? "+" : "-"}0.5*on/${frames})`;
            chain.push(`zoompan=z='${z}':d=${frames}:x='${x}':y='ih/2-(ih/zoom/2)':s=${W}x${H}:fps=${fps}`);
          }
        } else if (shot.zoom > 1) {
          // The tighter framing of every other shot.
          const zw = Math.round((W * shot.zoom) / 2) * 2;
          const zh = Math.round((H * shot.zoom) / 2) * 2;
          chain.push(`scale=${zw}:${zh}`, `crop=${W}:${H}`);
        }
        // A clip shorter than its shot holds its last frame to the end of the
        // shot; without this the whole video would stop where the clip runs out.
        if (kind === "video") chain.push(`tpad=stop_mode=clone:stop_duration=${len}`);
        chain.push(`setsar=1`, `trim=duration=${len}`, `setpts=PTS-STARTPTS`);
        const out = shots.length === 1 ? pre : `s${i}k${j}`;
        filters.push(`[${idx}:v]${chain.join(",")}[${out}]`);
        shotLabels.push(out);
      });
      if (shots.length > 1) filters.push(`${shotLabels.map((l) => `[${l}]`).join("")}concat=n=${shots.length}:v=1:a=0,fps=${fps},settb=1/${fps}[${pre}]`);
    }

    const label = `v${i}`;
    const caption = files.captionsAssPath ? null : files.captionFiles[i];
    if (caption) {
      const fontSize = Math.round(W * 0.058);
      const border = Math.max(2, Math.round(W * 0.004));
      const lineSpacing = Math.round(W * 0.012);
      const y = Math.round(H * 0.66);
      filters.push(
        `[${pre}]drawtext=fontfile='${/[\u0900-\u097F]/.test(scene.caption) && files.fontPathDevanagari ? files.fontPathDevanagari : captionFont}':textfile='${caption}':fontcolor=${ffColor(spec.textColor)}:fontsize=${fontSize}:` +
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
      filters.push(`[${prev}][${sceneLabels[k]}]xfade=transition=${transitionType}:duration=${t}:offset=${offset}[${out}]`);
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

  // The owner as presenter: full screen for the hook, then (below) in a
  // circle. Laid on before the punch-ins, so the key words push in on the
  // owner too. The full-screen picture dissolves into the next scene.
  const presenter = spec.presenter && (files.presenterHookPath || files.presenterCirclePath) ? spec.presenter : null;
  const blend = Math.max(t, 0.25);
  const hookEnd = presenter && files.presenterHookPath ? Math.min(Math.max(0, presenter.hookSeconds), totalD) : 0;
  if (presenter && files.presenterHookPath && hookEnd > 0) {
    const hookIndex = inputIndex++;
    inputArgs.push("-i", files.presenterHookPath);
    filters.push(
      `[${hookIndex}:v]setpts=PTS-STARTPTS,fps=${fps},trim=end=${(hookEnd + blend).toFixed(3)},scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${H},setsar=1,format=yuva420p,fade=t=out:st=${hookEnd.toFixed(3)}:d=${blend.toFixed(3)}:alpha=1[pvhook]`,
    );
    filters.push(`[${assembled}][pvhook]overlay=0:0:format=auto:eof_action=pass[vhook]`);
    assembled = "vhook";
  }

  // Punch-ins on key words: the picture eases closer as the word is said and
  // back after (before the captions, which stay the same size).
  const zoom = punchZoomExpr(pace?.punchIns ?? []);
  if (zoom) {
    filters.push(`[${assembled}]zoompan=z='${zoom}':d=1:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${W}x${H}:fps=${fps},setsar=1[vpunch]`);
    assembled = "vpunch";
  }

  // Animated captions: first a dark band over the lower part of the frame,
  // clear at its top edge and at full strength behind the words, then the
  // words themselves. Both go on before the fades, so they fade with the picture.
  if (files.captionsAssPath) {
    const scrimH = Math.round((H * CAPTION_SCRIM.height) / 2) * 2;
    const rows = 64;
    const ramp = Math.max(1, Math.round(rows * CAPTION_SCRIM.rampShare));
    const alpha = Math.round(255 * CAPTION_SCRIM.strength);
    filters.push(`color=c=black:s=16x${rows}:r=${fps}:d=${totalD.toFixed(3)},format=rgba,geq=r='0':g='0':b='0':a='${alpha}*min(1,Y/${ramp})',scale=${W}:${scrimH}:flags=bilinear[scrim]`);
    // No band behind whiteboard scenes: their words are on the white board.
    const bare: string[] = [];
    let at = 0;
    spec.scenes.forEach((scene, i) => {
      if (scene.bare) bare.push(`between(t,${at.toFixed(3)},${(at + durs[i]).toFixed(3)})`);
      at += durs[i];
    });
    // Nor over the owner while they fill the frame: the words read on them.
    if (hookEnd > 0) bare.push(`between(t,0,${hookEnd.toFixed(3)})`);
    const enable = bare.length ? `:enable='not(${bare.join("+")})'` : "";
    filters.push(`[${assembled}][scrim]overlay=0:${H - scrimH}:format=auto:eof_action=repeat${enable}[vscrim]`);
    filters.push(`[vscrim]ass=${files.captionsAssPath}${files.captionFontsDir ? `:fontsdir=${files.captionFontsDir}` : ""}[vcap]`);
    assembled = "vcap";
  }

  // After the hook, the owner in a circle with a ring in the brand's accent,
  // drawn over the picture, captions and boards, fading in as the full-screen picture fades
  // out. The close-up's file starts at circleStart, so its first frame lines
  // up with the voice; its last frame holds if the video runs a little longer.
  if (presenter && files.presenterCirclePath) {
    const circleIndex = inputIndex++;
    inputArgs.push("-i", files.presenterCirclePath);
    const { x, y, d, ring } = presenter.circle;
    const circleStart = Math.min(Math.max(0, presenter.circleStart), totalD);
    const showFrom = hookEnd > 0 ? Math.max(hookEnd, circleStart) : circleStart;
    const frames = Math.ceil(totalD * fps) + fps;
    const r = d / 2;
    const R = r + ring;
    const D = Math.round(R * 2);
    const rgb = ffColor(presenter.ring).slice(2);
    const [cr, cg, cb] = [0, 2, 4].map((k) => parseInt(rgb.slice(k, k + 2), 16));
    // One frame of each shape, drawn once and repeated (not drawn per frame).
    const disc = (size: number, radius: number) => `255*clip(${radius.toFixed(2)}-hypot(X+0.5-${(size / 2).toFixed(2)},Y+0.5-${(size / 2).toFixed(2)})+0.5,0,1)`;
    const still = `trim=end_frame=1,loop=loop=${frames}:size=1:start=0,setpts=N/${fps}/TB`;
    const fadeIn = showFrom > 0 ? `,fade=t=in:st=${showFrom.toFixed(3)}:d=${blend.toFixed(3)}:alpha=1` : "";
    filters.push(`color=c=black:s=${d}x${d}:r=${fps},format=gray,geq=lum='${disc(d, r)}',${still}[pmask]`);
    filters.push(`color=c=black:s=${D}x${D}:r=${fps},format=rgba,geq=r='${cr}':g='${cg}':b='${cb}':a='${disc(D, R)}',${still}${fadeIn}[pring]`);
    filters.push(`[${circleIndex}:v]setpts=PTS-STARTPTS+${circleStart.toFixed(3)}/TB,fps=${fps},scale=${d}:${d}:flags=lanczos,setsar=1,format=yuva420p[pface]`);
    filters.push(`[pface][pmask]alphamerge${fadeIn}[pcircle]`);
    const show = `enable='gte(t,${showFrom.toFixed(3)})'`;
    filters.push(`[${assembled}][pring]overlay=${x - ring}:${y - ring}:format=auto:eof_action=pass:${show}[vpring]`);
    filters.push(`[vpring][pcircle]overlay=${x}:${y}:format=auto:eof_action=repeat:${show}[vpres]`);
    assembled = "vpres";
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
  const voice = `[${audioIndex}:a]loudnorm=I=-16:TP=-1.5:LRA=11`;
  // Soft transition sounds: one short whoosh (filtered noise, made here, so
  // nothing to license), copied to each scene change, its peak on the cut.
  const allChanges = pace?.whoosh ? sceneChanges(durs).map((c) => c + t / 2 - PACE.whooshPeak).filter((c) => c > 0.3 && c < totalD - 0.6) : [];
  // A long video has many scene changes: at most 40 whooshes, spread evenly.
  const every = Math.ceil(allChanges.length / 40);
  const changes = every > 1 ? allChanges.filter((_, k) => k % every === 0) : allChanges;
  const whooshLabels: string[] = [];
  if (changes.length > 0) {
    const whooshIndex = inputIndex++;
    const len = PACE.whooshSeconds;
    inputArgs.push("-f", "lavfi", "-t", String(len), "-i", `anoisesrc=d=${len}:c=pink:r=${AUDIO_RATE}:a=0.5:s=7`);
    const split = changes.map((_, k) => `[wh${k}]`).join("");
    filters.push(
      `[${whooshIndex}:a]highpass=f=350,lowpass=f=4200,${AUDIO_FORMAT},afade=t=in:st=0:d=${PACE.whooshPeak},afade=t=out:st=${PACE.whooshPeak}:d=${(len - PACE.whooshPeak).toFixed(2)},volume=${PACE.whooshVolume}${changes.length > 1 ? `,asplit=${changes.length}${split}` : "[wh0]"}`,
    );
    changes.forEach((at, k) => {
      const ms = Math.round(at * 1000);
      filters.push(`[wh${k}]adelay=${ms}|${ms}[whd${k}]`);
      whooshLabels.push(`[whd${k}]`);
    });
  }
  if (spec.musicUrl && files.musicPath) {
    const musicIndex = inputIndex++;
    // The bed loops, bounded to a little past the video so it can never run out
    // first; "-shortest" then ends the file with the video.
    inputArgs.push("-stream_loop", "-1", "-t", (totalD + MUSIC_TAIL).toFixed(3), "-i", files.musicPath);
    // It eases in under the first words and fades out with the video, rather
    // than starting and stopping dead.
    const fadeOut = Math.min(MUSIC_FADE_OUT, totalD / 2);
    filters.push(
      `[${musicIndex}:a]${AUDIO_FORMAT},volume=${musicVolume},afade=t=in:st=0:d=${Math.min(MUSIC_FADE_IN, totalD / 2).toFixed(3)},` +
        `afade=t=out:st=${Math.max(0, totalD - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}[a2]`,
    );
    filters.push(`${voice},${AUDIO_FORMAT}[a1]`);
    // Order matters: amix discards whatever its FIRST input still has buffered
    // when that input ends, and loudnorm releases its last ~3 seconds only at
    // the end. With the voice first, every video lost its final words. The
    // music goes first (its spare tail is the part that may be dropped) and the
    // voice second, which amix always plays out in full.
    filters.push(`[a2]${whooshLabels.join("")}[a1]amix=inputs=${2 + whooshLabels.length}:duration=longest:normalize=0[aout]`);
  } else if (whooshLabels.length > 0) {
    // The voice last, so amix always plays it out in full (see above).
    filters.push(`${voice},${AUDIO_FORMAT}[a1]`);
    filters.push(`${whooshLabels.join("")}[a1]amix=inputs=${1 + whooshLabels.length}:duration=longest:normalize=0[aout]`);
  } else {
    filters.push(`${voice}[aout]`);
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
    // veryfast: about 40% less encoding time than medium (fewer GitHub
    // minutes), at the same size with CRF 20. YouTube, Instagram and Facebook
    // re-encode every upload, so the difference is not visible after posting.
    "-preset",
    "veryfast",
    // Quality with a ceiling on the bit rate, so files stay small: every
    // channel that publishes a video reads it from storage once, and the
    // storage's free daily downloads are limited. A long (landscape) video
    // is capped at 4.5 Mbit/s (about 240 MB for 7 minutes instead of ~400),
    // still above what YouTube streams at 1080p; a Short at 8 Mbit/s.
    ...(W > H ? ["-crf", "23", "-maxrate", "4500k", "-bufsize", "9000k"] : ["-crf", "20", "-maxrate", "8000k", "-bufsize", "16000k"]),
    "-pix_fmt",
    "yuv420p",
    "-r",
    String(fps),
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    // 48 kHz stereo is what YouTube, Instagram and Facebook expect (Instagram
    // accepts 48 kHz at most); without this the file inherits loudnorm's rate.
    "-ar",
    String(AUDIO_RATE),
    "-ac",
    "2",
    "-shortest",
    "-movflags",
    "+faststart",
    files.outPath,
  ];
}
