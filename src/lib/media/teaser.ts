// A vertical teaser of a long (landscape) YouTube video, for Instagram: the
// opening of the video (the hook and its first point), up to 55 seconds and
// ending where a scene ends, shown full width in the middle of a vertical
// frame over a blurred, darkened copy of itself, with the title above and
// "Full video on YouTube · link in bio" below (large at the end). It goes out
// as a Reel and, being under a minute, whole to the Story. Pure and tested.
import { assColor, assText } from "./slides";
import { DISPLAY_FONT } from "./cover";

export const TEASER_FRAME = { width: 1080, height: 1920 } as const;
export const TEASER_MAX_SECONDS = 55;
export const TEASER_MIN_SECONDS = 25;
// The closing call to watch the full video, shown large for the last seconds.
export const TEASER_END_SECONDS = 5;
export const TEASER_TAG = "instagram-teaser";
export const teaserOf = (contentId: string): string => `teaser-of:${contentId}`;

// Where the landscape video sits: full width, a little above the middle.
const VIDEO_HEIGHT = Math.round((TEASER_FRAME.width * 9) / 16 / 2) * 2;
export const TEASER_VIDEO_Y = Math.round((TEASER_FRAME.height - VIDEO_HEIGHT) / 2 - 60);

// How long the teaser runs: the whole video when it is short, otherwise up to
// the last scene that ends between 25 and 55 seconds (or 55 seconds).
export function teaserLength(total: number, sceneEnds: number[]): number {
  if (!(total > 0)) return 0;
  if (total <= TEASER_MAX_SECONDS) return Math.round(total * 100) / 100;
  const fits = sceneEnds.filter((b) => b >= TEASER_MIN_SECONDS && b <= TEASER_MAX_SECONDS).sort((a, b) => a - b);
  return fits.length > 0 ? Math.round(fits[fits.length - 1] * 100) / 100 : TEASER_MAX_SECONDS;
}

// The title in at most three lines of about 18 characters (cut with … when longer).
export function teaserTitleLines(title: string, perLine = 18, maxLines = 3): string[] {
  const words = title.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    if (line && `${line} ${w}`.length > perLine) {
      lines.push(line);
      line = w;
      if (lines.length === maxLines) break;
    } else line = line ? `${line} ${w}` : w;
  }
  if (lines.length < maxLines && line) lines.push(line);
  const used = lines.join(" ").split(" ").length;
  if (used < words.length && lines.length > 0) lines[lines.length - 1] = `${lines[lines.length - 1].replace(/[.,:;!?]+$/, "")}…`;
  return lines;
}

const t = (s: number) => {
  const v = Math.max(0, s);
  const h = Math.floor(v / 3600);
  const m = Math.floor((v % 3600) / 60);
  return `${h}:${String(m).padStart(2, "0")}:${(v % 60).toFixed(2).padStart(5, "0")}`;
};

// The words over the teaser, as an ASS file for FFmpeg's `ass` filter.
export function teaserAss(opts: { title: string; seconds: number; accent: string; text?: string; label?: string; cta?: string; link?: string }): string {
  const { width, height } = TEASER_FRAME;
  const end = Math.max(1, opts.seconds);
  const accent = assColor(opts.accent);
  const white = assColor(opts.text ?? "#FFFFFF");
  const black = "&H000000&";
  const onAccent = /^#?([0-9a-f]{6})$/i.test(opts.accent) && (() => {
    const n = parseInt(opts.accent.replace("#", ""), 16);
    return 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 150;
  })() ? "&H111111&" : "&HFFFFFF&";
  const lines = teaserTitleLines(opts.title);
  const titleSize = lines.some((l) => l.length > 14) ? 84 : 96;
  const videoBottom = TEASER_VIDEO_Y + VIDEO_HEIGHT;
  const ev = (layer: number, from: number, to: number, body: string) => `Dialogue: ${layer},${t(from)},${t(to)},Default,,0,0,0,,${body}`;
  const fade = "\\fad(250,0)";
  const label = (opts.label ?? "New on YouTube").toUpperCase();
  const cta = opts.cta ?? "Watch the full video on YouTube";
  const link = opts.link ?? "Link in bio";
  const endAt = Math.max(0, end - TEASER_END_SECONDS);
  const boxW = 900;
  const boxH = 230;
  const boxY = videoBottom + 120;
  const x0 = (width - boxW) / 2;
  const r = 26;
  const box = `m ${x0 + r} ${boxY} l ${x0 + boxW - r} ${boxY} b ${x0 + boxW} ${boxY} ${x0 + boxW} ${boxY} ${x0 + boxW} ${boxY + r} l ${x0 + boxW} ${boxY + boxH - r} b ${x0 + boxW} ${boxY + boxH} ${x0 + boxW} ${boxY + boxH} ${x0 + boxW - r} ${boxY + boxH} l ${x0 + r} ${boxY + boxH} b ${x0} ${boxY + boxH} ${x0} ${boxY + boxH} ${x0} ${boxY + boxH - r} l ${x0} ${boxY + r} b ${x0} ${boxY} ${x0} ${boxY} ${x0 + r} ${boxY}`;
  const events = [
    // Above the video: a small label in the accent colour, then the title.
    ev(2, 0, end, `{\\an2\\pos(${width / 2},${TEASER_VIDEO_Y - 60 - (lines.length - 1) * Math.round(titleSize * 1.05) - titleSize - 24})${fade}\\fn${DISPLAY_FONT}\\fs52\\fsp6\\c${accent}\\bord3\\3c${black}\\shad2}${assText(label)}`),
    ev(2, 0, end, `{\\an2\\pos(${width / 2},${TEASER_VIDEO_Y - 50})${fade}\\q2\\fn${DISPLAY_FONT}\\fs${titleSize}\\fsp2\\c${white}\\bord4\\3c${black}\\shad3\\4c${black}\\4a&H60&}${lines.map(assText).join("\\N")}`),
    // Below the video until the end card: where the rest of it is.
    ev(2, 0, endAt, `{\\an8\\pos(${width / 2},${videoBottom + 70})${fade}\\fn${DISPLAY_FONT}\\fs52\\fsp3\\c${white}\\bord3\\3c${black}\\shad2}FULL VIDEO ON {\\c${accent}}YOUTUBE`),
    // The end card: a box in the accent colour with the call, the link line beneath.
    ev(1, endAt, end, `{\\an7\\pos(0,0)\\p1\\bord0\\shad0\\c${accent}\\fad(300,0)\\t(0,300,\\fscx100\\fscy100)}${box}{\\p0}`),
    ev(2, endAt, end, `{\\an5\\pos(${width / 2},${boxY + boxH / 2})\\q2\\fad(300,0)\\fn${DISPLAY_FONT}\\fs64\\fsp2\\c${onAccent}\\bord0\\shad0}${assText(cta.toUpperCase())}`),
    ev(2, endAt + 0.3, end, `{\\an8\\pos(${width / 2},${boxY + boxH + 40})\\fad(300,0)\\fn${DISPLAY_FONT}\\fs58\\fsp3\\c${white}\\bord3\\3c${black}\\shad2}${assText(link.toUpperCase())}  ▶`),
  ];
  return [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    "WrapStyle: 2",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Default,${DISPLAY_FONT},60,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,5,60,60,0,1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ...events,
    "",
  ].join("\n");
}

// FFmpeg arguments: the opening `seconds` of the long video, full width over
// a blurred, darkened copy filling the vertical frame, the words on top, a
// short fade out at the end.
export function teaserArgs(opts: { input: string; assPath: string; fontsDir: string | null; seconds: number; output: string }): string[] {
  const { width, height } = TEASER_FRAME;
  const s = Math.max(1, opts.seconds);
  const out = Math.max(0, s - 0.6).toFixed(2);
  const ass = `ass=${opts.assPath}${opts.fontsDir ? `:fontsdir=${opts.fontsDir}` : ""}`;
  const video = `[0:v]split=2[a][b];[a]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},gblur=sigma=30,eq=brightness=-0.22:saturation=0.8[bg];[b]scale=${width}:-2[fg];[bg][fg]overlay=0:${TEASER_VIDEO_Y},${ass},fade=t=out:st=${out}:d=0.6,format=yuv420p[v]`;
  const audio = `[0:a]afade=t=out:st=${out}:d=0.6[au]`;
  return ["-y", "-hide_banner", "-loglevel", "error", "-t", s.toFixed(2), "-i", opts.input, "-filter_complex", `${video};${audio}`, "-map", "[v]", "-map", "[au]", "-r", "30", "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", opts.output];
}
