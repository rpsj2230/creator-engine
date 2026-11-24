// Turns a carousel or image post into branded slide images.
//
// The words come from the post; this file decides what goes on each slide and
// writes the instructions FFmpeg needs to draw it. Text is laid out by libass
// (through FFmpeg's `ass` filter), which wraps lines, shapes Hindi correctly and
// falls back to another installed font for any character the brand font lacks.
// The worker measures the drawn text and shrinks it until it fits, so a long
// slide can never run off the edge. Pure and tested: no files, no network.
import { splitSentences } from "./scenes";

// 4:5 portrait: the tallest shape Instagram and Facebook show in the feed.
export const SLIDE_FRAME = { width: 1080, height: 1350 } as const;
export const SLIDE_MARGIN = 96;
// The band the main text must stay inside (below the header, above the footer).
export const SLIDE_SAFE = { top: 230, bottom: 1140 } as const;
// Text sizes are tried largest first until the slide fits.
export const SLIDE_SCALES = [1, 0.92, 0.84, 0.76, 0.68, 0.6, 0.52] as const;

export type SlideRole = "cover" | "point" | "closing" | "single";
export type Slide = {
  index: number;
  total: number;
  role: SlideRole;
  // A list number lifted out of the text ("1. Email filters" -> "01"), or "".
  numeral: string;
  heading: string;
  body: string;
};

export type SlideTheme = {
  background: string; // #RRGGBB
  // The brand's secondary colour; the background wash runs towards it. When
  // not set, the wash runs towards a tint of the accent.
  secondary?: string | null;
  accent: string;
  text: string;
  font: string;
  // Small line above the cover title, usually the pillar ("AI & AUTOMATION").
  label: string;
  // Shown in the top corner of every slide: the handle, or the brand name.
  handle: string;
  // Shown at the foot of the closing slide.
  tagline: string;
  language: string;
};

const isSeparator = /^\s*-{3,}\s*$/m;
const tidy = (s: string) => s.replace(/\s+/g, " ").trim();
const stripEnd = (s: string) => s.replace(/[.।॥:]+$/u, "").trim();

// Splits one slide's text into a headline and supporting text.
function headAndBody(text: string): { heading: string; body: string } {
  const lines = text.split(/\n+/).map(tidy).filter(Boolean);
  if (lines.length > 1) return { heading: stripEnd(lines[0]), body: lines.slice(1).join("\n") };
  const sentences = splitSentences(lines[0] ?? "");
  // A short opening sentence reads as a headline; otherwise the whole slide is one.
  if (sentences.length >= 2 && sentences[0].length <= 70) return { heading: stripEnd(sentences[0]), body: sentences.slice(1).join(" ") };
  return { heading: sentences.length === 1 ? stripEnd(sentences[0]) : tidy(text), body: "" };
}

// The slides for a post: one per carousel slide, or a single slide for an image
// post. Other formats (videos, text posts) have none.
export function parseSlides(format: string, hook: string, script: string): Slide[] {
  const kind = format.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (kind === "image") {
    const sentences = splitSentences(tidy(script));
    const lead = tidy(hook) || sentences[0] || "";
    if (!lead) return [];
    const rest = sentences.length > 0 && stripEnd(sentences[0]).toLowerCase() === stripEnd(lead).toLowerCase() ? sentences.slice(1) : sentences;
    // An image carries a headline and a line or two, not a paragraph.
    const body: string[] = [];
    for (const sentence of rest) {
      if ([...body, sentence].join(" ").length > 190) break;
      body.push(sentence);
    }
    return [{ index: 0, total: 1, role: "single", numeral: "", heading: stripEnd(lead), body: body.join(" ") }];
  }
  if (kind !== "carousel") return [];

  const chunks = (isSeparator.test(script) ? script.split(/^\s*-{3,}\s*$/m) : script.split(/\n{2,}/)).map((c) => c.trim()).filter(Boolean);
  const total = chunks.length;
  return chunks.map((chunk, index) => {
    const role: SlideRole = index === 0 ? "cover" : index === total - 1 && total >= 3 ? "closing" : "point";
    if (role === "cover") return { index, total, role, numeral: "", heading: stripEnd(tidy(chunk)), body: "" };
    const numbered = role === "point" ? /^(\d{1,2})[.)]\s+([\s\S]*)$/.exec(chunk) : null;
    const { heading, body } = headAndBody(numbered ? numbered[2] : chunk);
    return { index, total, role, numeral: numbered ? numbered[1].padStart(2, "0") : "", heading, body };
  });
}

// ------------------------------------------------------------------ colour
const HEX = /^#[0-9a-fA-F]{6}$/;
const rgb = (hex: string): [number, number, number] => {
  const h = HEX.test(hex) ? hex.slice(1) : "000000";
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
};
// `amount` of `b` mixed into `a` (0 = all a, 1 = all b), as #RRGGBB.
export function mix(a: string, b: string, amount: number): string {
  const [ar, ag, ab] = rgb(a);
  const [br, bg, bb] = rgb(b);
  const t = Math.min(1, Math.max(0, amount));
  const c = (x: number, y: number) => Math.round(x + (y - x) * t).toString(16).padStart(2, "0");
  return `#${c(ar, br)}${c(ag, bg)}${c(ab, bb)}`;
}
// ASS colours are &HBBGGRR& (blue first).
export function assColor(hex: string): string {
  const [r, g, b] = rgb(hex);
  const h = (n: number) => n.toString(16).padStart(2, "0").toUpperCase();
  return `&H${h(b)}${h(g)}${h(r)}&`;
}
const ff = (hex: string) => `0x${(HEX.test(hex) ? hex : "#000000").slice(1)}`;

// ------------------------------------------------------------------ text
// Text placed in an ASS line: braces and backslashes would be read as commands.
// Lines only wrap at spaces, so a very long unbroken run (a web address, say)
// is given a space every 22 characters rather than running off the slide.
export function assText(text: string): string {
  return text
    .replace(/\S{34,}/g, (run) => run.match(/.{1,22}/gu)?.join(" ") ?? run)
    .replace(/\\/g, "/")
    .replace(/\{/g, "(")
    .replace(/\}/g, ")")
    .replace(/\r?\n/g, "\\N")
    .trim();
}

const SIZE = {
  cover: { heading: 104, body: 0, numeral: 0 },
  point: { heading: 76, body: 50, numeral: 150 },
  closing: { heading: 82, body: 52, numeral: 0 },
  single: { heading: 96, body: 52, numeral: 0 },
} as const;
const px = (n: number, scale: number) => Math.max(12, Math.round(n * scale));

// The main block of a slide as one ASS line: an optional label or numeral, the
// headline, then the supporting text, each in its own size and colour.
export function slideBlock(slide: Slide, theme: SlideTheme, scale: number): string {
  const size = SIZE[slide.role];
  const accent = assColor(theme.accent);
  const strong = assColor(theme.text);
  const soft = assColor(mix(theme.text, theme.background, 0.22));
  const gap = (n: number) => `\\N{\\fs${px(n, scale)}} \\N`;
  const parts: string[] = [];
  if (slide.role === "cover" && theme.label.trim()) parts.push(`{\\b1\\fs${px(34, scale)}\\fsp4\\c${accent}}${assText(theme.label.toUpperCase())}{\\fsp0}${gap(22)}`);
  if (slide.numeral) parts.push(`{\\b1\\fs${px(size.numeral, scale)}\\c${accent}}${assText(slide.numeral)}\\N`);
  parts.push(`{\\b1\\fs${px(size.heading, scale)}\\c${slide.role === "closing" ? accent : strong}}${assText(slide.heading)}`);
  if (slide.body.trim()) parts.push(`${gap(30)}{\\b0\\fs${px(size.body, scale)}\\c${soft}}${assText(slide.body)}`);
  return parts.join("");
}

const SWIPE: Record<string, string> = { English: "Swipe  →", Hindi: "आगे स्वाइप करें  →" };

// A complete ASS document for one slide. `top` is where the main block starts;
// with `measure` only the main block is drawn, so its real size can be read.
export function slideAss(slide: Slide, theme: SlideTheme, opts: { scale: number; top: number; measure?: boolean }): string {
  const { width, height } = SLIDE_FRAME;
  const m = SLIDE_MARGIN;
  const quiet = assColor(mix(theme.text, theme.background, 0.45));
  const font = theme.font.replace(/[,{}\\]/g, " ").trim() || "Sans";
  const event = (text: string) => `Dialogue: 0,0:00:00.00,0:01:00.00,Main,,0,0,0,,${text}`;
  const lines = [event(`{\\an7\\pos(${m},${Math.round(opts.top)})}${slideBlock(slide, theme, opts.scale)}`)];
  if (!opts.measure) {
    const counter = slide.total > 1 ? `${String(slide.index + 1).padStart(2, "0")} / ${String(slide.total).padStart(2, "0")}` : "";
    if (theme.handle.trim()) lines.push(event(`{\\an7\\pos(${m},${m - 8})\\b1\\fs34\\c${quiet}}${assText(theme.handle)}`));
    if (counter) lines.push(event(`{\\an9\\pos(${width - m},${m - 8})\\b1\\fs34\\c${quiet}}${counter}`));
    const foot = slide.role === "closing" || slide.role === "single" ? theme.tagline : slide.total > 1 ? (SWIPE[/hindi/i.test(theme.language) ? "Hindi" : "English"] ?? SWIPE.English) : "";
    if (foot.trim()) lines.push(event(`{\\an1\\pos(${m},${height - m + 8})\\b1\\fs36\\c${slide.role === "closing" || slide.role === "single" ? quiet : assColor(theme.accent)}}${assText(foot)}`));
  }
  return [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    "WrapStyle: 0",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    // The margins set the wrapping width for every line.
    `Style: Main,${font},60,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,${m},${m},0,1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ...lines,
    "",
  ].join("\n");
}

// ------------------------------------------------------------------ fitting
export type Box = { x1: number; y1: number; x2: number; y2: number };

// Reads the drawn text's bounding box from FFmpeg's `bbox` filter output.
export function parseBbox(log: string): Box | null {
  const all = [...log.matchAll(/x1:(\d+)\s+x2:(\d+)\s+y1:(\d+)\s+y2:(\d+)/g)];
  const last = all[all.length - 1];
  return last ? { x1: Number(last[1]), x2: Number(last[2]), y1: Number(last[3]), y2: Number(last[4]) } : null;
}

// Whether a measured block fits the slide, and where to put it so it sits in
// the middle of the safe band (a cover sits a little above the middle).
export function placeBlock(box: Box, measuredTop: number, role: SlideRole): { fits: boolean; top: number; barY: number } {
  const band = SLIDE_SAFE.bottom - SLIDE_SAFE.top;
  const textHeight = box.y2 - box.y1;
  const fits = textHeight <= band - 44 && box.x2 <= SLIDE_FRAME.width - SLIDE_MARGIN + 6;
  const lift = role === "cover" ? 40 : 0;
  // Where the first drawn pixel should land, leaving room above for the bar.
  const wanted = Math.max(SLIDE_SAFE.top + 44, Math.round(SLIDE_SAFE.top + (band - textHeight) / 2 + 22 - lift));
  // The block's own origin sits `inset` above its first drawn pixel.
  const inset = box.y1 - measuredTop;
  return { fits, top: wanted - inset, barY: wanted - 44 };
}

// ------------------------------------------------------------------ ffmpeg
// The background mark: the largest it may be, as a share of the slide's width
// and height, and its opacity. It is shown whole and centred on the slide.
export const GHOST = { width: 0.74, height: 0.5, opacity: 0.06 } as const;

// Reads how transparent a mark is: FFmpeg prints the average of its alpha
// channel (0 = fully see-through, 255 = solid).
export function slideAlphaArgs(path: string): string[] {
  return ["-hide_banner", "-loglevel", "error", "-i", path, "-vf", "format=rgba,alphaextract,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-", "-frames:v", "1", "-f", "null", "-"];
}

// Whether a mark can be drawn large behind the text. A logo saved on a solid
// background would turn into a pale rectangle, so only a mark with a real
// transparent area qualifies.
export function canGhost(alphaOutput: string): boolean {
  const m = /lavfi\.signalstats\.YAVG=([\d.]+)/.exec(alphaOutput);
  return m !== null && Number(m[1]) < 215;
}

// Measures the main block: drawn alone in white on black, then boxed.
export function slideMeasureArgs(assPath: string): string[] {
  const { width, height } = SLIDE_FRAME;
  return ["-hide_banner", "-f", "lavfi", "-i", `color=c=black:s=${width}x${height}:r=1`, "-vf", `ass=${assPath},bbox=min_val=24`, "-frames:v", "1", "-f", "null", "-"];
}

// Draws the finished slide: a soft diagonal gradient in the brand's colours, the
// accent bar, the text, and the watermark in the bottom-right corner.
export function slideRenderArgs(opts: {
  assPath: string;
  outPath: string;
  theme: SlideTheme;
  barY: number;
  // `ghost` also draws the mark large and faint behind the text. It is only
  // right for a mark with a transparent background (see slideAlphaArgs).
  watermark?: { path: string; scale: number; opacity: number; ghost?: boolean } | null;
}): string[] {
  const { width, height } = SLIDE_FRAME;
  // A diagonal wash from the background colour (top-left) towards a tint of
  // the accent (bottom-right). It is computed per pixel rather than taken from
  // FFmpeg's `gradients` source, whose angle differs from one run to the next:
  // every slide of a carousel must share exactly the same background.
  const [r0, g0, b0] = rgb(opts.theme.background);
  const [r1, g1, b1] = rgb(opts.theme.secondary && HEX.test(opts.theme.secondary) ? mix(opts.theme.background, opts.theme.secondary, 0.55) : mix(opts.theme.background, opts.theme.accent, 0.26));
  const t = "(X/W*0.45+Y/H*0.55)";
  const channel = (from: number, to: number) => `'${from}+(${to - from})*${t}*${t}'`;
  const wash = `geq=r=${channel(r0, r1)}:g=${channel(g0, g1)}:b=${channel(b0, b1)}`;
  const args = ["-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", `color=c=black:s=${width}x${height}:r=1`];
  const backdrop = `[0:v]format=rgb24,${wash},drawbox=x=${SLIDE_MARGIN}:y=${Math.round(opts.barY)}:w=110:h=10:color=${ff(opts.theme.accent)}:t=fill`;
  const text = `ass=${opts.assPath}`;
  if (opts.watermark) {
    args.push("-i", opts.watermark.path);
    const wmWidth = Math.max(8, Math.round(width * opts.watermark.scale));
    const alpha = Math.min(1, Math.max(0, opts.watermark.opacity));
    const corner = `scale=${wmWidth}:-1,format=rgba,colorchannelmixer=aa=${alpha}[wm]`;
    const place = `overlay=main_w-overlay_w-${SLIDE_MARGIN - 24}:main_h-overlay_h-${SLIDE_MARGIN - 24}:format=auto[out]`;
    if (opts.watermark.ghost) {
      // The same mark, large and very faint, whole and centred behind the text:
      // recoloured to the text colour so any logo reads as one quiet shape.
      const [tr, tg, tb] = rgb(opts.theme.text);
      const maxW = Math.round(width * GHOST.width);
      const maxH = Math.round(height * GHOST.height);
      args.push(
        "-filter_complex",
        `[1:v]split=2[wa][wb];` +
          // A small logo is enlarged a great deal here, so it is scaled smoothly
          // and softened a touch to hide the stair-steps.
          `[wa]scale=w=${maxW}:h=${maxH}:force_original_aspect_ratio=decrease:flags=lanczos,format=rgba,gblur=sigma=2.2,lutrgb=r=${tr}:g=${tg}:b=${tb},colorchannelmixer=aa=${GHOST.opacity}[ghost];` +
          `${backdrop}[bg0];[bg0][ghost]overlay=(main_w-overlay_w)/2:(main_h-overlay_h)/2:format=auto,${text}[bg];` +
          `[wb]${corner};[bg][wm]${place}`,
        "-map",
        "[out]",
      );
    } else {
      args.push("-filter_complex", `${backdrop},${text}[bg];[1:v]${corner};[bg][wm]${place}`, "-map", "[out]");
    }
  } else {
    args.push("-vf", `${backdrop},${text}`.replace("[0:v]", ""));
  }
  args.push("-frames:v", "1", "-q:v", "2", "-pix_fmt", "yuvj444p", opts.outPath);
  return args;
}
