// The cover of a video: the picture people see before they press play, in the
// feed, the Reels tab, on YouTube and on LinkedIn. A few strong words from the
// post's title, large and outlined, with the key word in the brand's accent
// colour, over the video's own first picture. Pure and tested: the worker
// draws it with FFmpeg and libass, and each channel is sent it as the cover.
import { assColor, assText } from "./slides";
import { ffColor } from "./ffmpeg";

export const COVER_FRAME = { width: 1080, height: 1920 } as const;
// Instagram shows the middle square of a reel's cover in the feed and the
// middle 3:4 on the profile grid, so the words stay inside the middle square
// (y 420 to 1500 of 1920) and every crop shows them whole.
export const COVER_SAFE = { top: 470, bottom: 1450 } as const;
// The side margins also set how wide a line may run before it wraps.
export const COVER_MARGIN = 80;
// Covers are kept small enough for every channel (LinkedIn takes at most 2 MB).
export const COVER_MAX_BYTES = 2 * 1024 * 1024;
// In the video itself the same words open the first scene, above the captions.
export const TITLE_CARD = { seconds: 2.2, y: 0.3 } as const;

const MAX_WORDS = 8;
const MAX_CHARS = 48;
const SMALL = new Set(
  "a an and or of to in on for your you with is are it its at by from this that how why what into as be my our their the not no do does can when than then so if vs".split(" "),
);
const isDevanagari = (text: string) => /[ऀ-ॿ]/.test(text);
const tidy = (text: string) => text.replace(/\s+/g, " ").trim();
const bare = (word: string) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

// The words on the cover: the title (or the hook's first sentence when there
// is no title), short enough to read at a glance. A long title keeps its part
// before a colon or dash, or its first words, never ending on a small word.
export function coverLine(title: string, hook?: string | null): string {
  let line = tidy(title) || tidy(hook ?? "").split(/(?<=[.!?।])\s+/)[0] || "";
  line = line.replace(/[.।॥:;,]+$/u, "").trim();
  const words = () => line.split(" ").filter(Boolean);
  if (words().length <= MAX_WORDS && line.length <= MAX_CHARS) return line;
  const head = line.split(/\s*(?::|\s[-–—]\s)\s*/)[0]?.trim() ?? "";
  if (head && head !== line && head.split(" ").length >= 2 && head.length <= MAX_CHARS) return head;
  const kept: string[] = [];
  for (const word of words()) {
    if (kept.length >= MAX_WORDS || [...kept, word].join(" ").length > MAX_CHARS) break;
    kept.push(word);
  }
  while (kept.length > 2 && SMALL.has(bare(kept[kept.length - 1]).toLowerCase())) kept.pop();
  return kept.join(" ").replace(/[.,:;–—-]+$/u, "");
}

// Which words are drawn in the accent colour: a number when there is one,
// else a short capitalised name (AI, NRI, UPI), else the longest real word.
export function coverHighlights(line: string): number[] {
  const words = line.split(" ").map(bare);
  const numbers = words.flatMap((w, i) => (/\d/.test(w) ? [i] : []));
  if (numbers.length > 0) return numbers;
  const acronyms = words.flatMap((w, i) => (/^[A-Z]{2,5}s?$/.test(w) ? [i] : []));
  if (acronyms.length > 0) return acronyms.slice(0, 2);
  let best = -1;
  words.forEach((w, i) => {
    if (SMALL.has(w.toLowerCase()) || w.length < 3) return;
    if (best < 0 || w.length >= words[best].length) best = i;
  });
  return best >= 0 ? [best] : [];
}

// The size the words are drawn at: larger for fewer letters.
export function coverFontSize(line: string): number {
  const n = line.length;
  return n <= 16 ? 168 : n <= 26 ? 148 : n <= 36 ? 132 : 118;
}

// Capitals read best on a cover, but a plural name keeps its small "s"
// ("NRIs", not "NRIS"), and Hindi has no capitals.
const capital = (word: string) => (/^[A-Z]{2,}s$/.test(bare(word)) ? word : word.toUpperCase());

export type CoverTheme = { accent: string; text: string; font: string; hindiFont: string };

// The cover's words as one ASS text: an optional small label (the pillar),
// then the line in capitals (Latin script), the key words in the accent.
export function coverText(line: string, theme: CoverTheme, opts: { label?: string; size?: number } = {}): string {
  const hindi = isDevanagari(line);
  const size = opts.size ?? coverFontSize(line);
  const accent = assColor(theme.accent);
  const main = assColor(theme.text);
  const marked = new Set(coverHighlights(line));
  const body = line
    .split(" ")
    .map((word) => (hindi ? word : capital(word)))
    .map((word, i) => (marked.has(i) ? `{\\c${accent}}${assText(word)}{\\c${main}}` : assText(word)))
    .join(" ");
  // Letter spacing breaks how Hindi letters join, so it is used for Latin only.
  const face = hindi ? `\\fn${theme.hindiFont}` : `\\fn${theme.font}\\fsp1`;
  const label = (opts.label ?? "").trim();
  const labelHindi = isDevanagari(label);
  const top = label
    ? `{${labelHindi ? `\\fn${theme.hindiFont}` : `\\fn${theme.font}\\fsp4`}\\fs${Math.round(size * 0.34)}\\c${accent}\\bord${Math.max(3, Math.round(size * 0.03))}}${assText(labelHindi ? label : label.toUpperCase())}\\N{\\fsp0\\fs${Math.round(size * 0.2)}} \\N`
    : "";
  return `${top}{${face}\\fs${size}\\c${main}\\b1\\bord${Math.max(5, Math.round(size * 0.06))}\\shad${Math.max(3, Math.round(size * 0.04))}}${body}`;
}

const assHeader = (font: string, width: number, height: number, margin: number) => [
  "[Script Info]",
  "ScriptType: v4.00+",
  `PlayResX: ${width}`,
  `PlayResY: ${height}`,
  "WrapStyle: 0",
  "ScaledBorderAndShadow: yes",
  "",
  "[V4+ Styles]",
  "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
  `Style: Cover,${font},100,&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,6,4,5,${margin},${margin},0,1`,
  "",
  "[Events]",
  "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
];

// The whole ASS document for a cover: the words centred in the safe square.
export function coverAss(line: string, theme: CoverTheme, opts: { label?: string } = {}): string {
  const { width } = COVER_FRAME;
  const y = Math.round((COVER_SAFE.top + COVER_SAFE.bottom) / 2);
  const event = `Dialogue: 0,0:00:00.00,0:01:00.00,Cover,,0,0,0,,{\\an5\\pos(${width / 2},${y})}${coverText(line, theme, opts)}`;
  return [...assHeader(theme.font, COVER_FRAME.width, COVER_FRAME.height, COVER_MARGIN), event, ""].join("\n");
}

// The same words opening the video, in its upper part (the captions run
// lower down), fading out after a couple of seconds. Added to the video's
// caption file, whose frame and fonts it shares.
export function titleCardEvent(line: string, theme: CoverTheme, frame: { width: number; height: number }, style = "Cap"): string {
  const size = Math.round(coverFontSize(line) * 0.8 * (frame.width / COVER_FRAME.width));
  const y = Math.round(frame.height * TITLE_CARD.y);
  const end = `0:00:0${Math.floor(TITLE_CARD.seconds)}.${String(Math.round((TITLE_CARD.seconds % 1) * 100)).padStart(2, "0")}`;
  return `Dialogue: 2,0:00:00.00,${end},${style},,${COVER_MARGIN},${COVER_MARGIN},0,,{\\an5\\pos(${frame.width / 2},${y})\\q0\\fad(120,380)}${coverText(line, theme, { size })}`;
}

// The FFmpeg arguments that draw the cover as a JPEG: the picture filling the
// frame (a carousel's first slide is shown whole, over a blurred copy of
// itself, and carries its own words), darkened a little so the words stand
// out, the words, and the brand's watermark in its corner.
export function coverArgs(opts: {
  picture: { path: string; kind: "image" | "video"; fit?: "cover" | "contain" } | null;
  assPath: string | null;
  fontsDir?: string | null;
  background: string;
  watermark?: { path: string; position: "top_left" | "top_right" | "bottom_left" | "bottom_right"; scale: number; opacity: number; margin: number } | null;
  outPath: string;
}): string[] {
  const { width: W, height: H } = COVER_FRAME;
  const args = ["-y", "-hide_banner", "-loglevel", "error"];
  if (!opts.picture) args.push("-f", "lavfi", "-i", `color=c=${ffColor(opts.background)}:s=${W}x${H}:r=1`);
  else if (opts.picture.kind === "video") args.push("-ss", "1", "-i", opts.picture.path);
  else args.push("-i", opts.picture.path);
  const steps: string[] = [];
  if (opts.picture?.fit === "contain") {
    const bw = Math.round(W / 8 / 2) * 2;
    const bh = Math.round(H / 8 / 2) * 2;
    steps.push(
      `[0:v]setsar=1,split=2[fg0][bg0]`,
      `[bg0]scale=${bw}:${bh}:force_original_aspect_ratio=increase,crop=${bw}:${bh},boxblur=8:2,eq=brightness=-0.12:saturation=0.9,scale=${W}:${H},setsar=1[bg]`,
      `[fg0]scale=${W}:${H}:force_original_aspect_ratio=decrease,setsar=1[fg]`,
      `[bg][fg]overlay=(W-w)/2:(H-h)/2,format=yuv420p[pic]`,
    );
  } else {
    const shade = opts.picture ? `,eq=contrast=1.05:saturation=1.15:brightness=-0.04,drawbox=x=0:y=0:w=iw:h=ih:color=black@0.34:t=fill` : "";
    steps.push(`[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,format=yuv420p${shade}[pic]`);
  }
  let last = "pic";
  if (opts.assPath) {
    steps.push(`[${last}]ass=${opts.assPath}${opts.fontsDir ? `:fontsdir=${opts.fontsDir}` : ""}[txt]`);
    last = "txt";
  }
  if (opts.watermark) {
    args.push("-i", opts.watermark.path);
    const wmWidth = Math.max(8, Math.round(W * opts.watermark.scale));
    const m = Math.round(Math.min(W, H) * Math.max(0, opts.watermark.margin));
    const left = opts.watermark.position.endsWith("left");
    const top = opts.watermark.position.startsWith("top");
    const x = left ? `${m}` : `main_w-overlay_w-${m}`;
    const y = top ? `${m}` : `main_h-overlay_h-${m}`;
    steps.push(`[1:v]scale=${wmWidth}:-1,format=rgba,colorchannelmixer=aa=${Math.min(1, Math.max(0, opts.watermark.opacity))}[wm]`, `[${last}][wm]overlay=${x}:${y}:format=auto[out]`);
    last = "out";
  }
  args.push("-filter_complex", steps.join(";"), "-map", `[${last}]`, "-frames:v", "1", "-q:v", "3", "-pix_fmt", "yuvj420p", opts.outPath);
  return args;
}

// A caption file with the title card added as its last event.
export const withTitleCard = (ass: string, event: string): string => `${ass.replace(/\s*$/, "")}\n${event}\n`;
