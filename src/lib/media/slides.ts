// Turns a carousel or image post into branded slide images.
//
// The words come from the post; this file decides what goes on each slide and
// writes the instructions FFmpeg needs to draw it. Text is laid out by libass
// (through FFmpeg's `ass` filter), which wraps lines, shapes Hindi correctly and
// falls back to another installed font for any character the brand font lacks.
// The worker measures the drawn text and shrinks it until it fits, so a long
// slide can never run off the edge. Pure and tested: no files, no network.
import { carouselChunks, splitSentences } from "./scenes";

// 4:5 portrait: the tallest shape Instagram and Facebook show in the feed.
export const SLIDE_FRAME = { width: 1080, height: 1350 } as const;
export const SLIDE_MARGIN = 96;
// The band the main text must stay inside (below the header, above the footer).
export const SLIDE_SAFE = { top: 230, bottom: 1140 } as const;
// Text sizes are tried largest first until the slide fits.
export const SLIDE_SCALES = [1, 0.92, 0.84, 0.76, 0.68, 0.6, 0.52] as const;

export type SlideRole = "cover" | "point" | "closing" | "single" | "diagram";
export type Slide = {
  index: number;
  total: number;
  role: SlideRole;
  // A list number lifted out of the text ("1. Email filters" -> "01"), or "".
  numeral: string;
  heading: string;
  body: string;
  // A flow written on the slide ("Load → Clean → Chunk"): drawn as boxes
  // joined by arrows below the heading (role "diagram").
  flow?: string[];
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

// A flow written on one line with arrows ("Load → Clean → Chunk → Embed"):
// its 3 to 6 steps, and the slide's other lines. Pure.
export const FLOW_ARROW = /\s*(?:→|->|⟶|➜|➔|=>)\s*/;
const FLOW_HEADING = "Step by step";
export function flowOf(text: string): { flow: string[]; rest: string } | null {
  const lines = text.split(/\n+/).map(tidy).filter(Boolean);
  for (const [i, line] of lines.entries()) {
    const parts = line.split(FLOW_ARROW).map((p) => stripEnd(p.replace(/^[("'“]+|[)"'”]+$/g, "").trim())).filter(Boolean);
    if (parts.length >= 3 && parts.length <= 6 && parts.every((p) => p.length <= 30)) {
      return { flow: parts, rest: lines.filter((_, j) => j !== i).join("\n") };
    }
  }
  return null;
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

  const chunks = carouselChunks(script);
  const total = chunks.length;
  return chunks.map((chunk, index) => {
    // A slide that writes a flow with arrows gets it drawn as a diagram.
    const drawn = index > 0 ? flowOf(chunk) : null;
    if (drawn) {
      const { heading, body } = headAndBody(drawn.rest || FLOW_HEADING);
      return { index, total, role: "diagram", numeral: "", heading, body, flow: drawn.flow };
    }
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
  diagram: { heading: 70, body: 42, numeral: 0 },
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

// ------------------------------------------------------------------ diagrams
// Where a diagram slide's drawing sits: below its words, above the footer.
export const DIAGRAM_TOP = 600;
const DIAGRAM_BOTTOM = 1130;

function roundRect(x0: number, y0: number, x1: number, y1: number, r: number, reverse = false): string {
  const k = Math.round(Math.min(r, (x1 - x0) / 2, (y1 - y0) / 2));
  return reverse
    ? `m ${x0 + k} ${y0} b ${x0} ${y0} ${x0} ${y0} ${x0} ${y0 + k} l ${x0} ${y1 - k} b ${x0} ${y1} ${x0} ${y1} ${x0 + k} ${y1} l ${x1 - k} ${y1} b ${x1} ${y1} ${x1} ${y1} ${x1} ${y1 - k} l ${x1} ${y0 + k} b ${x1} ${y0} ${x1} ${y0} ${x1 - k} ${y0} l ${x0 + k} ${y0}`
    : `m ${x0 + k} ${y0} l ${x1 - k} ${y0} b ${x1} ${y0} ${x1} ${y0} ${x1} ${y0 + k} l ${x1} ${y1 - k} b ${x1} ${y1} ${x1} ${y1} ${x1 - k} ${y1} l ${x0 + k} ${y1} b ${x0} ${y1} ${x0} ${y1} ${x0} ${y1 - k} l ${x0} ${y0 + k} b ${x0} ${y0} ${x0} ${y0} ${x0 + k} ${y0}`;
}

// Black or white, whichever reads on a colour.
const onColour = (hex: string) => {
  const [r, g, b] = rgb(hex);
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? "#111111" : "#FFFFFF";
};

// A flow as a drawing: one box per step, top to bottom, joined by arrows;
// the last step filled in the accent colour. ASS events (drawn by libass).
export function flowDiagram(flow: string[], theme: SlideTheme): string[] {
  const steps = flow.slice(0, 6);
  const n = steps.length;
  const { width } = SLIDE_FRAME;
  const cx = Math.round(width / 2);
  const gap = n >= 5 ? 30 : 40;
  const boxH = Math.min(110, Math.floor((DIAGRAM_BOTTOM - DIAGRAM_TOP - (n - 1) * gap) / n));
  const total = n * boxH + (n - 1) * gap;
  let y = Math.round(DIAGRAM_TOP + (DIAGRAM_BOTTOM - DIAGRAM_TOP - total) / 2);
  const size = n >= 5 ? 40 : 46;
  const fitSize = (t: string) => Math.max(26, Math.min(size, Math.floor(760 / Math.max(1, t.length * 0.56))));
  const longest = Math.max(...steps.map((t) => t.length * 0.56 * fitSize(t)));
  const boxW = Math.min(width - 2 * SLIDE_MARGIN, Math.max(440, Math.round(longest + 120)));
  const x0 = cx - Math.round(boxW / 2);
  const x1 = x0 + boxW;
  const accent = assColor(theme.accent);
  const fill = assColor(mix(theme.background, theme.text, 0.1));
  const ink = assColor(theme.text);
  const onAccent = assColor(onColour(theme.accent));
  const draw = (colour: string, shape: string) => `{\\an7\\pos(0,0)\\p1\\bord0\\shad0\\c${colour}}${shape}{\\p0}`;
  const out: string[] = [];
  steps.forEach((step, i) => {
    const lastStep = i === n - 1;
    const top = y;
    const bottom = y + boxH;
    out.push(draw(lastStep ? accent : fill, roundRect(x0, top, x1, bottom, 20)));
    if (!lastStep) out.push(draw(accent, `${roundRect(x0, top, x1, bottom, 20)} ${roundRect(x0 + 4, top + 4, x1 - 4, bottom - 4, 16, true)}`));
    out.push(`{\\an5\\q2\\pos(${cx},${Math.round((top + bottom) / 2)})\\b1\\fs${fitSize(step)}\\c${lastStep ? onAccent : ink}\\bord0\\shad0}${assText(step)}`);
    if (!lastStep) {
      const a0 = bottom + 6;
      const a1 = bottom + gap - 6;
      const head = Math.min(16, Math.round((a1 - a0) * 0.6));
      out.push(draw(accent, `m ${cx - 5} ${a0} l ${cx + 5} ${a0} l ${cx + 5} ${a1 - head} l ${cx + 16} ${a1 - head} l ${cx} ${a1} l ${cx - 16} ${a1 - head} l ${cx - 5} ${a1 - head}`));
    }
    y = bottom + gap;
  });
  return out;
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
  if (!opts.measure && slide.flow && slide.flow.length >= 2) lines.push(...flowDiagram(slide.flow, theme).map(event));
  if (!opts.measure) {
    const counter = slide.total > 1 ? `${String(slide.index + 1).padStart(2, "0")} / ${String(slide.total).padStart(2, "0")}` : "";
    if (theme.handle.trim()) lines.push(event(`{\\an7\\pos(${m},${m - 8})\\b1\\fs34\\c${quiet}}${assText(theme.handle)}`));
    if (counter) lines.push(event(`{\\an9\\pos(${width - m},${m - 8})\\b1\\fs34\\c${quiet}}${counter}`));
    const last = slide.role === "closing" || slide.role === "single" || (slide.role === "diagram" && slide.index === slide.total - 1);
    const foot = last ? theme.tagline : slide.total > 1 ? (SWIPE[/hindi/i.test(theme.language) ? "Hindi" : "English"] ?? SWIPE.English) : "";
    if (foot.trim()) lines.push(event(`{\\an1\\pos(${m},${height - m + 8})\\b1\\fs36\\c${last ? quiet : assColor(theme.accent)}}${assText(foot)}`));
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
  // A diagram slide keeps its words at the top, above the drawing.
  const fits = textHeight <= (role === "diagram" ? DIAGRAM_TOP - SLIDE_SAFE.top - 80 : band - 44) && box.x2 <= SLIDE_FRAME.width - SLIDE_MARGIN + 6;
  const lift = role === "cover" ? 40 : 0;
  // Where the first drawn pixel should land, leaving room above for the bar.
  const wanted = role === "diagram" ? SLIDE_SAFE.top + 44 : Math.max(SLIDE_SAFE.top + 44, Math.round(SLIDE_SAFE.top + (band - textHeight) / 2 + 22 - lift));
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
