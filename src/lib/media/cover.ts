// The cover of a video: the picture people see before they press play, in the
// feed, the Reels tab, on YouTube and on LinkedIn. A few strong words from the
// post's title, large and outlined, with the key word in the brand's accent
// colour, over the video's own first picture. Pure and tested: the worker
// draws it with FFmpeg and libass, and each channel is sent it as the cover.
import { assColor, assText } from "./slides";
import { ffColor } from "./ffmpeg";

export const COVER_FRAME = { width: 1080, height: 1920 } as const;
// A long (landscape) video's thumbnail, as YouTube shows it.
export const THUMBNAIL_FRAME = { width: 1280, height: 720 } as const;
export type CoverFrame = { width: number; height: number };
const isWide = (f: CoverFrame) => f.width > f.height;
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
const COUNTS: Record<string, string> = { two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", eleven: "11", twelve: "12" };
const ARTICLES = new Set(["a", "an", "the"]);
// Words a shortened line must not end on ("… about CPF before").
const DANGLING = new Set("before after about over under without using via between should could would will must need know".split(" "));
const FILLER = /\b(?:to (?:ask|know|consider|check|try|learn|remember)|you (?:should|need to|must))\b/gi;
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
  const fits = () => words().length <= MAX_WORDS && line.length <= MAX_CHARS;
  // Counts as digits: "4 questions" reads faster than "Four questions".
  line = words().map((w) => (COUNTS[bare(w).toLowerCase()] ? w.replace(bare(w), COUNTS[bare(w).toLowerCase()]) : w)).join(" ");
  if (fits()) return line;
  // Shortened without losing what it is about: first the articles, then
  // words that add nothing on a cover ("questions to ask" → "questions"),
  // so "… accepting a Singapore job offer" keeps "Singapore job offer".
  line = words().filter((w, i) => i === 0 || !ARTICLES.has(bare(w).toLowerCase())).join(" ");
  if (fits()) return line;
  line = tidy(line.replace(FILLER, " "));
  if (fits()) return line;
  const head = line.split(/\s*(?::|\s[-–—]\s)\s*/)[0]?.trim() ?? "";
  if (head && head !== line && head.split(" ").length >= 2 && head.length <= MAX_CHARS) return head;
  const kept: string[] = [];
  for (const word of words()) {
    if (kept.length >= MAX_WORDS || [...kept, word].join(" ").length > MAX_CHARS) break;
    kept.push(word);
  }
  while (kept.length > 2 && (SMALL.has(bare(kept[kept.length - 1]).toLowerCase()) || DANGLING.has(bare(kept[kept.length - 1]).toLowerCase()))) kept.pop();
  return kept.join(" ").replace(/[.,:;–—-]+$/u, "");
}

// Which words are drawn in the accent colour: a number when there is one,
// else a short capitalised name (AI, NRI, UPI), else the longest real word.
// The names the title is about (Singapore, CPF), when given, are coloured
// too, so the topic stands out beside the number.
export function coverHighlights(line: string, keys: string[] = []): number[] {
  const words = line.split(" ").map(bare);
  const numbers = words.flatMap((w, i) => (/\d/.test(w) ? [i] : []));
  const stems = keys.map((k) => k.toLowerCase().replace(/s$/, "")).filter((k) => k.length >= 2);
  const named = words.flatMap((w, i) => (!numbers.includes(i) && stems.some((k) => w.toLowerCase().startsWith(k.length > 5 ? k.slice(0, -1) : k)) ? [i] : [])).slice(0, 2);
  if (numbers.length + named.length > 0) return [...numbers, ...named].sort((a, b) => a - b);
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


// ---------------------------------------------------------------- bold layout
// The cover is drawn like a thumbnail people stop for: a heavy, narrow
// display face (Anton, bundled), each line sized to fill the width (so short
// lines are huge), the key word alone on its line in a solid box of the
// brand's accent colour, small linking words kept small, over a background
// blurred and darkened so nothing written in the picture shows through.

export const DISPLAY_FONT = "Anton";
// Anton's letter widths, as a share of its em (from the font file).
const ANTON: Record<string, number> = {
  A: 0.485, B: 0.479, C: 0.474, D: 0.493, E: 0.412, F: 0.399, G: 0.485, H: 0.499, I: 0.227, J: 0.466, K: 0.472, L: 0.397, M: 0.746,
  N: 0.498, O: 0.486, P: 0.472, Q: 0.494, R: 0.477, S: 0.461, T: 0.396, U: 0.474, V: 0.469, W: 0.712, X: 0.484, Y: 0.446, Z: 0.41,
  "0": 0.494, "1": 0.331, "2": 0.494, "3": 0.494, "4": 0.494, "5": 0.494, "6": 0.494, "7": 0.494, "8": 0.494, "9": 0.494,
  " ": 0.234, "%": 1.057, "?": 0.492, "!": 0.229, "'": 0.214, "’": 0.232, "-": 0.311, ":": 0.242, ",": 0.236, ".": 0.229, "&": 0.52,
  "/": 0.405, "₹": 0.509, $: 0.462, "+": 0.355, "#": 0.546, '"': 0.429, "(": 0.291, ")": 0.291, s: 0.475,
};
// libass sizes a font so its whole line (winAscent + winDescent) equals the
// size: Anton's em is 2048 of 3550 units of it, its capitals 1760, and the
// baseline sits 2876 below the top of the line.
const EM = 2048 / 3550;
const CAP = 1760 / 3550;
const ASCENT = 2876 / 3550;
const SPACING = 2;
const MAX_SIZE = 420;
const MAX_LINES = 4;
// The keyword's box: padding around the capitals, as a share of the size.
const PAD_X = 0.1;
const PAD_Y = 0.09;

const emWidth = (text: string): number => {
  let em = 0;
  for (const ch of text) em += ANTON[ch] ?? 0.5;
  return em;
};
const spacingOf = (text: string): number => SPACING * Math.max(0, [...text].length - 1);

export function displayWidth(text: string, size: number): number {
  return emWidth(text) * size * EM + spacingOf(text);
}

// The largest size at which the text fits the width (letter spacing included).
export function fitDisplay(text: string, width: number): number {
  return Math.floor((width - spacingOf(text)) / Math.max(0.01, emWidth(text) * EM));
}

export type CoverRow = { text: string; words: string[]; size: number; box: boolean; small: boolean; accent: number[]; centerY: number; width: number };
export type CoverLayout = { rows: CoverRow[]; label: { text: string; size: number; centerY: number } | null };

// Every way of cutting the words into 1 to 4 lines, in order.
function partitions(n: number, maxLines: number): number[][] {
  const out: number[][] = [];
  const walk = (start: number, cuts: number[]) => {
    if (start === n) {
      out.push(cuts);
      return;
    }
    if (cuts.length >= maxLines) return;
    for (let end = start + 1; end <= n; end += 1) walk(end, [...cuts, end]);
  };
  walk(0, []);
  return out;
}

// Words kept small on a cover, beside the big ones: the linking words above
// plus common short verbs and pronouns ("to get", "what I", "we were").
const LINKING = new Set([...SMALL, ..."get got i me we us he she they them was were will has have had about after before over up out just all more most much".split(" ")]);

export function layoutCover(line: string, opts: { label?: string; keys?: string[]; width?: number; top?: number; bottom?: number; margin?: number; maxSize?: number } = {}): CoverLayout {
  const width = opts.width ?? COVER_FRAME.width;
  const top = opts.top ?? COVER_SAFE.top;
  const bottom = opts.bottom ?? COVER_SAFE.bottom;
  const margin = opts.margin ?? COVER_MARGIN - 10;
  const maxSize = opts.maxSize ?? MAX_SIZE;
  const words = tidy(line).split(" ").filter(Boolean).map(capital);
  if (words.length === 0) return { rows: [], label: null };
  const highlights = coverHighlights(tidy(line), opts.keys);
  const key = highlights.length === 1 ? highlights[0] : -1;
  const label = (opts.label ?? "").trim().toUpperCase();
  const labelSize = label ? Math.round(Math.min(118, maxSize * 0.28)) : 0;
  const labelBlock = label ? labelSize * CAP + labelSize * 0.55 : 0;
  const avail = width - 2 * margin;

  let best: { score: number; rows: CoverRow[] } | null = null;
  for (const cuts of partitions(words.length, Math.min(MAX_LINES, words.length))) {
    let start = 0;
    const rows: CoverRow[] = cuts.map((end) => {
      const ws = words.slice(start, end);
      const idx = Array.from({ length: end - start }, (_, i) => start + i);
      start = end;
      const text = ws.join(" ");
      const box = ws.length === 1 && idx[0] === key && bare(ws[0]).length >= 2;
      const small = ws.every((w) => LINKING.has(bare(w).toLowerCase()));
      const fitted = (avail - spacingOf(text)) / (emWidth(text) * EM + (box ? 2 * PAD_X : 0));
      return { text, words: ws, size: Math.min(maxSize, fitted), box, small, accent: box ? [] : idx.flatMap((i, j) => (highlights.includes(i) ? [j] : [])), centerY: 0, width: 0 };
    });
    // Linking words stay small beside the big ones ("to get", "of the").
    const bigs = rows.filter((r) => !r.small).map((r) => r.size);
    const biggest = bigs.length ? Math.max(...bigs) : maxSize;
    for (const r of rows) if (r.small && bigs.length) r.size = Math.min(r.size, biggest * 0.5);
    // A line far smaller than its neighbours reads as a mistake: lines that
    // are not linking words are kept within 2.4x of each other.
    const smallestBig = bigs.length ? Math.min(...rows.filter((r) => !r.small).map((r) => r.size)) : 0;
    for (const r of rows) if (!r.small) r.size = Math.min(r.size, smallestBig * 2.4);
    const gapOf = (a: CoverRow, b: CoverRow) => Math.min(a.size, b.size) * 0.17 + (a.box || b.box ? Math.max(a.box ? a.size : 0, b.box ? b.size : 0) * PAD_Y : 0);
    const height = (rs: CoverRow[]) => rs.reduce((h, r, i) => h + r.size * CAP + (r.box ? 2 * r.size * PAD_Y : 0) + (i > 0 ? gapOf(rs[i - 1], r) : 0), 0);
    const room = bottom - top - labelBlock;
    const scale = Math.min(1, room / height(rows));
    for (const r of rows) r.size = Math.floor(r.size * scale);
    const main = rows.filter((r) => !r.small).map((r) => r.size);
    if (main.length === 0) continue;
    let score = Math.min(...main) * 0.6 + (main.reduce((a, b) => a + b, 0) / main.length) * 0.4;
    if (rows.some((r) => r.box)) score *= 1.15;
    if (rows.length === 1 && words.length > 2) score *= 0.75;
    if (rows[rows.length - 1].small) score *= 0.6;
    if (rows.some((r) => r.words.length > 3)) score *= 0.85;
    // One line of linking words reads well ("to get"); several look broken.
    const smallRows = rows.filter((r) => r.small).length;
    if (smallRows > 1) score *= 0.55;
    // A line should not end on a linking word ("… OF", "… TO"): it belongs
    // with the words after it.
    for (const r of rows.slice(0, -1)) if (!r.small && r.words.length > 1 && LINKING.has(bare(r.words[r.words.length - 1]).toLowerCase())) score *= 0.8;
    // A lone little word on a line of its own, except an opening "Why" or "How".
    if (rows.some((r, i) => r.small && r.words.length === 1 && i > 0)) score *= 0.8;
    if (!best || score > best.score + 0.5) best = { score, rows };
  }
  const rows = best?.rows ?? [];
  // Stacked from the middle of the safe square, the label above.
  const gapOf = (a: CoverRow, b: CoverRow) => Math.min(a.size, b.size) * 0.17 + (a.box || b.box ? Math.max(a.box ? a.size : 0, b.box ? b.size : 0) * PAD_Y : 0);
  const blockHeight = labelBlock + rows.reduce((h, r, i) => h + r.size * CAP + (r.box ? 2 * r.size * PAD_Y : 0) + (i > 0 ? gapOf(rows[i - 1], r) : 0), 0);
  let y = (top + bottom) / 2 - blockHeight / 2;
  const labelOut = label ? { text: label, size: labelSize, centerY: Math.round(y + (labelSize * CAP) / 2) } : null;
  y += labelBlock;
  rows.forEach((r, i) => {
    if (i > 0) y += gapOf(rows[i - 1], r);
    const capH = r.size * CAP;
    const padY = r.box ? r.size * PAD_Y : 0;
    r.centerY = Math.round(y + padY + capH / 2);
    r.width = Math.round(displayWidth(r.text, r.size));
    y += capH + 2 * padY;
  });
  return { rows, label: labelOut };
}

// Dark text on a light accent, white on a dark one.
export function onColor(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return "#ffffff";
  const n = parseInt(m[1], 16);
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const lum = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return lum > 0.35 ? "#0b1220" : "#ffffff";
}

// A rounded rectangle as an ASS drawing, centred on (cx, cy).
function roundedBox(cx: number, cy: number, w: number, h: number, r: number): string {
  const x0 = Math.round(cx - w / 2);
  const y0 = Math.round(cy - h / 2);
  const x1 = x0 + Math.round(w);
  const y1 = y0 + Math.round(h);
  const k = Math.round(r);
  return `m ${x0 + k} ${y0} l ${x1 - k} ${y0} b ${x1} ${y0} ${x1} ${y0} ${x1} ${y0 + k} l ${x1} ${y1 - k} b ${x1} ${y1} ${x1} ${y1} ${x1 - k} ${y1} l ${x0 + k} ${y1} b ${x0} ${y1} ${x0} ${y1} ${x0} ${y1 - k} l ${x0} ${y0 + k} b ${x0} ${y0} ${x0} ${y0} ${x0 + k} ${y0}`;
}

// The cover's words as ASS events (boxes on layer 1, words on layer 2), in
// the given frame. `extra` is added to every event's override (e.g. a fade).
export function coverEvents(layout: CoverLayout, theme: CoverTheme, opts: { start: string; end: string; style: string; width: number; extra?: string; cx?: number }): string[] {
  const cx = Math.round(opts.cx ?? opts.width / 2);
  const accent = assColor(theme.accent);
  const main = assColor(theme.text);
  const onAccent = assColor(onColor(theme.accent));
  const black = "&H000000&";
  const extra = opts.extra ?? "";
  // \an5 centres the whole line (ascent and descent); the capitals sit a
  // little lower, so the line is lifted to centre the capitals.
  const lift = (size: number) => Math.round(size * (ASCENT - 0.5 - CAP / 2));
  const out: string[] = [];
  const dialogue = (layer: number, body: string) => `Dialogue: ${layer},${opts.start},${opts.end},${opts.style},,0,0,0,,${body}`;
  if (layout.label) {
    const l = layout.label;
    out.push(dialogue(2, `{\\an5\\q2\\pos(${cx},${l.centerY - lift(l.size)})${extra}\\fn${DISPLAY_FONT}\\fs${l.size}\\fsp6\\b0\\c${accent}\\bord${Math.max(3, Math.round(l.size * 0.06))}\\3c${black}\\shad0}${assText(l.text)}`));
  }
  for (const r of layout.rows) {
    const y = r.centerY - lift(r.size);
    if (r.box) {
      const w = r.width + 2 * r.size * PAD_X;
      const h = r.size * CAP + 2 * r.size * PAD_Y;
      out.push(dialogue(1, `{\\an7\\pos(0,0)${extra}\\p1\\bord0\\shad${Math.max(4, Math.round(r.size * 0.035))}\\4c${black}\\4a&H70&\\c${accent}}${roundedBox(cx, r.centerY, w, h, r.size * 0.06)}{\\p0}`));
      out.push(dialogue(2, `{\\an5\\q2\\pos(${cx},${y})${extra}\\fn${DISPLAY_FONT}\\fs${r.size}\\fsp${SPACING}\\b0\\c${onAccent}\\bord0\\shad0}${assText(r.text)}`));
      continue;
    }
    const body = r.words.map((w, j) => (r.accent.includes(j) ? `{\\c${accent}}${assText(w)}{\\c${main}}` : assText(w))).join(" ");
    out.push(dialogue(2, `{\\an5\\q2\\pos(${cx},${y})${extra}\\fn${DISPLAY_FONT}\\fs${r.size}\\fsp${SPACING}\\b0\\c${main}\\bord${Math.max(4, Math.round(r.size * 0.045))}\\3c${black}\\shad${Math.max(4, Math.round(r.size * 0.05))}\\4c${black}\\4a&H50&}${body}`));
  }
  return out;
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

// The owner beside the words (about half the covers of presenter videos,
// Settings → Presenter): cut out of one of their looks, with a soft shadow
// behind them (a white outline looked like a sticker on a real photo).
// On a landscape thumbnail they stand on the right and the words fill the
// left; on a vertical cover the words sit above them and their face stays
// inside the middle square every crop shows. Shares of the frame.
export const COVER_PERSON = {
  wide: { box: { width: 0.46, height: 0.97 }, words: { left: 0.035, right: 0.58, top: 0.1, bottom: 0.9 } },
  tall: { box: { width: 1, height: 0.6 }, words: { top: COVER_SAFE.top - 30, bottom: 800 } },
  // The shadow: how far it spreads (a share of the frame's shorter side) and
  // how dark it is at its darkest.
  shadow: { spread: 0.014, opacity: 0.6 },
} as const;

// Where the owner goes on a cover of this frame: the box their cut-out is
// fitted into (in pixels, even), and its place (FFmpeg overlay expressions).
// The cut-out (presenter.py cut_out) ends where the body is cut, and has a
// clear margin only on the sides that are not cut; it sits on the bottom
// edge, against the right edge of a thumbnail, so every cut runs along an
// edge of the cover and no cut shows: the head and shoulders stand free.
export function coverPersonPlacement(frame: CoverFrame): { boxW: number; boxH: number; shadow: number; x: string; y: string } {
  const even = (n: number) => Math.round(n / 2) * 2;
  const shadow = Math.max(4, Math.round(Math.min(frame.width, frame.height) * COVER_PERSON.shadow.spread));
  if (isWide(frame)) {
    const p = COVER_PERSON.wide;
    return { boxW: even(frame.width * p.box.width), boxH: even(frame.height * p.box.height), shadow, x: "W-w", y: "H-h" };
  }
  const p = COVER_PERSON.tall;
  return { boxW: even(frame.width * p.box.width), boxH: even(frame.height * p.box.height), shadow, x: "(W-w)/2", y: "H-h" };
}

// The whole ASS document for a cover: the words centred in the safe square
// (or, with the owner on the cover, beside or above them).
export function coverAss(line: string, theme: CoverTheme, opts: { label?: string; keys?: string[]; frame?: CoverFrame; person?: boolean } = {}): string {
  const frame = opts.frame ?? COVER_FRAME;
  const { width } = frame;
  const header = assHeader(theme.font, frame.width, frame.height, COVER_MARGIN);
  if (opts.person && !isDevanagari(line)) {
    if (isWide(frame)) {
      const w = COVER_PERSON.wide.words;
      const left = Math.round(frame.width * w.left);
      const right = Math.round(frame.width * w.right);
      const layout = layoutCover(line, { label: opts.label, keys: opts.keys, width: right - left, top: Math.round(frame.height * w.top), bottom: Math.round(frame.height * w.bottom), margin: Math.round(frame.width * 0.01), maxSize: Math.round(frame.height * 0.3) });
      return [...header, ...coverEvents(layout, theme, { start: "0:00:00.00", end: "0:01:00.00", style: "Cover", width, cx: (left + right) / 2 }), ""].join("\n");
    }
    const w = COVER_PERSON.tall.words;
    const layout = layoutCover(line, { label: opts.label, keys: opts.keys, top: w.top, bottom: w.bottom, maxSize: 300 });
    return [...header, ...coverEvents(layout, theme, { start: "0:00:00.00", end: "0:01:00.00", style: "Cover", width }), ""].join("\n");
  }
  if (isWide(frame) && !isDevanagari(line)) {
    // A landscape thumbnail: the same bold words, filling the middle of the frame.
    const layout = layoutCover(line, { label: opts.label, keys: opts.keys, width, top: Math.round(frame.height * 0.1), bottom: Math.round(frame.height * 0.9), margin: Math.round(frame.width * 0.06), maxSize: Math.round(frame.height * 0.36) });
    return [...header, ...coverEvents(layout, theme, { start: "0:00:00.00", end: "0:01:00.00", style: "Cover", width }), ""].join("\n");
  }
  if (isDevanagari(line)) {
    // Anton has no Hindi letters: Hindi keeps the bold Noto face, centred.
    const y = Math.round((COVER_SAFE.top + COVER_SAFE.bottom) / 2);
    const event = `Dialogue: 0,0:00:00.00,0:01:00.00,Cover,,0,0,0,,{\\an5\\pos(${width / 2},${y})}${coverText(line, theme, opts)}`;
    return [...header, event, ""].join("\n");
  }
  const events = coverEvents(layoutCover(line, { label: opts.label, keys: opts.keys }), theme, { start: "0:00:00.00", end: "0:01:00.00", style: "Cover", width });
  return [...header, ...events, ""].join("\n");
}

// The same words opening the video, in its upper part (the captions run
// lower down), fading out after a couple of seconds. Added to the video's
// caption file, whose frame and fonts it shares.
export function titleCardEvent(line: string, theme: CoverTheme, frame: { width: number; height: number }, style = "Cap", keys: string[] = []): string {
  const end = `0:00:0${Math.floor(TITLE_CARD.seconds)}.${String(Math.round((TITLE_CARD.seconds % 1) * 100)).padStart(2, "0")}`;
  const fade = "\\fad(120,380)";
  if (isDevanagari(line)) {
    const size = Math.round(coverFontSize(line) * 0.8 * (frame.width / COVER_FRAME.width));
    const y = Math.round(frame.height * TITLE_CARD.y);
    return `Dialogue: 2,0:00:00.00,${end},${style},,${COVER_MARGIN},${COVER_MARGIN},0,,{\\an5\\pos(${frame.width / 2},${y})\\q0${fade}}${coverText(line, theme, { size })}`;
  }
  // The bold cover layout in the upper part (the captions run lower down),
  // over a dimmed frame so nothing in the first picture shows through it.
  const k = frame.width / COVER_FRAME.width;
  const centre = frame.height * TITLE_CARD.y;
  const half = frame.height * 0.17;
  const layout = layoutCover(line, { keys, width: frame.width, top: centre - half, bottom: centre + half, margin: Math.round((COVER_MARGIN - 10) * k), maxSize: Math.round(MAX_SIZE * 0.75 * k) });
  const dim = `Dialogue: 1,0:00:00.00,${end},${style},,0,0,0,,{\\an7\\pos(0,0)${fade}\\p1\\bord0\\shad0\\c&H000000&\\1a&H30&}m 0 0 l ${frame.width} 0 l ${frame.width} ${frame.height} l 0 ${frame.height}{\\p0}`;
  return [dim, ...coverEvents(layout, theme, { start: "0:00:00.00", end, style, width: frame.width, extra: fade }).map((e) => e.replace(/^Dialogue: (\d)/, (_, l: string) => `Dialogue: ${Number(l) + 1}`))].join("\n");
}

// The brand's own backdrop, behind the owner on a cover: the brand's
// background colour with a soft glow of its accent colour in the upper right,
// as on the brand's own frames and channel art (a cut-out over a blurred stock
// picture looked pasted on). Shares of the frame; strength is how far the
// glow's middle moves from the background towards the accent.
export const COVER_BACKDROP = { x: 0.7, y: 0.24, radius: 0.6, strength: 0.14, falloff: 1.6 } as const;

const rgbOf = (hex: string): [number, number, number] => {
  const h = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex.slice(1) : "000000";
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
};

// The FFmpeg filter that paints the backdrop over a frame of the background
// colour (an RGB frame of this size).
export function backdropFilter(background: string, accent: string, frame: CoverFrame): string {
  const b = COVER_BACKDROP;
  const cx = Math.round(frame.width * b.x);
  const cy = Math.round(frame.height * b.y);
  const r = Math.round(Math.hypot(frame.width, frame.height) * b.radius);
  const glow = `pow(max(0\\,1-hypot(X-${cx}\\,Y-${cy})/${r})\\,${b.falloff})`;
  const base = rgbOf(background);
  const top = rgbOf(accent);
  const channel = (i: number) => `${base[i]}+${((top[i] - base[i]) * b.strength).toFixed(2)}*${glow}`;
  return `format=rgb24,geq=r='${channel(0)}':g='${channel(1)}':b='${channel(2)}'`;
}

// Where the watermark goes on a cover. On a vertical cover the owner fills
// the bottom edge from side to side, so a watermark set at the bottom moves to
// the top corner on the same side, clear of them and of the words.
export function coverWatermarkPosition(position: "top_left" | "top_right" | "bottom_left" | "bottom_right", frame: CoverFrame, person: boolean): "top_left" | "top_right" | "bottom_left" | "bottom_right" {
  if (!person || isWide(frame) || !position.startsWith("bottom")) return position;
  return position === "bottom_left" ? "top_left" : "top_right";
}

// The FFmpeg arguments that draw the cover as a JPEG: the picture filling the
// frame (a carousel's first slide is shown whole, over a blurred copy of
// itself, and carries its own words), darkened a little so the words stand
// out, the words, and the brand's watermark in its corner. With the owner on
// the cover (and the accent colour given), the brand's backdrop takes the
// picture's place.
export function coverArgs(opts: {
  picture: { path: string; kind: "image" | "video"; fit?: "cover" | "contain" } | null;
  assPath: string | null;
  fontsDir?: string | null;
  background: string;
  watermark?: { path: string; position: "top_left" | "top_right" | "bottom_left" | "bottom_right"; scale: number; opacity: number; margin: number } | null;
  outPath: string;
  // The thumbnail's size: the vertical cover unless given (a landscape thumbnail for long videos).
  frame?: CoverFrame;
  // The owner cut out (a PNG with a clear background), placed by
  // coverPersonPlacement under the words; the words then go beside them
  // (coverAss with person: true).
  person?: { path: string } | null;
  // The brand's accent colour, for the backdrop behind the owner.
  accent?: string | null;
}): string[] {
  const frame = opts.frame ?? COVER_FRAME;
  const { width: W, height: H } = frame;
  const args = ["-y", "-hide_banner", "-loglevel", "error"];
  const backdrop = Boolean(opts.person && opts.accent && opts.picture?.fit !== "contain");
  if (!opts.picture || backdrop) args.push("-f", "lavfi", "-i", `color=c=${ffColor(opts.background)}:s=${W}x${H}:r=1`);
  else if (opts.picture.kind === "video") args.push("-ss", "1", "-i", opts.picture.path);
  else args.push("-i", opts.picture.path);
  const steps: string[] = [];
  if (backdrop) {
    steps.push(`[0:v]${backdropFilter(opts.background, opts.accent as string, frame)},setsar=1,format=yuv420p[pic]`);
  } else if (opts.picture?.fit === "contain") {
    const bw = Math.round(W / 8 / 2) * 2;
    const bh = Math.round(H / 8 / 2) * 2;
    steps.push(
      `[0:v]setsar=1,split=2[fg0][bg0]`,
      `[bg0]scale=${bw}:${bh}:force_original_aspect_ratio=increase,crop=${bw}:${bh},boxblur=8:2,eq=brightness=-0.12:saturation=0.9,scale=${W}:${H},setsar=1[bg]`,
      `[fg0]scale=${W}:${H}:force_original_aspect_ratio=decrease,setsar=1[fg]`,
      `[bg][fg]overlay=(W-w)/2:(H-h)/2,format=yuv420p[pic]`,
    );
  } else {
    // Blurred hard and darkened: the picture gives colour and mood, and any
    // words already in it (a slide, a graphic, a sign) can never be read
    // behind the cover's own words.
    const bw = Math.round(W / 10 / 2) * 2;
    const bh = Math.round(H / 10 / 2) * 2;
    const shade = opts.picture ? `,scale=${bw}:${bh},gblur=sigma=5,scale=${W}:${H}:flags=bicubic,eq=contrast=1.08:saturation=1.25:brightness=-0.06,drawbox=x=0:y=0:w=iw:h=ih:color=black@0.42:t=fill,vignette=angle=PI/4` : "";
    steps.push(`[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,format=yuv420p${shade}[pic]`);
  }
  let last = "pic";
  let next = 1;
  if (opts.person) {
    const index = next++;
    args.push("-i", opts.person.path);
    const p = coverPersonPlacement({ width: W, height: H });
    // The shadow: the cut-out's shape in black, softened, under it. It
    // spreads into the cut-out's clear margins (none along a cut).
    steps.push(
      `[${index}:v]format=rgba,scale=${p.boxW}:${p.boxH}:force_original_aspect_ratio=decrease:flags=lanczos,setsar=1,split=2[pc][pe]`,
      `[pe]format=yuva444p,lutyuv=y=16:u=128:v=128:a=val*${COVER_PERSON.shadow.opacity},gblur=sigma=${(p.shadow / 2).toFixed(1)}:planes=8[ps]`,
      `[${last}][ps]overlay=${p.x}:${p.y}:format=auto[pol]`,
      `[pol][pc]overlay=${p.x}:${p.y}:format=auto,format=yuv420p[pp]`,
    );
    last = "pp";
  }
  if (opts.assPath) {
    steps.push(`[${last}]ass=${opts.assPath}${opts.fontsDir ? `:fontsdir=${opts.fontsDir}` : ""}[txt]`);
    last = "txt";
  }
  if (opts.watermark) {
    const index = next++;
    args.push("-i", opts.watermark.path);
    const wmWidth = Math.max(8, Math.round(W * opts.watermark.scale));
    const m = Math.round(Math.min(W, H) * Math.max(0, opts.watermark.margin));
    const position = coverWatermarkPosition(opts.watermark.position, frame, Boolean(opts.person));
    const left = position.endsWith("left");
    const top = position.startsWith("top");
    const x = left ? `${m}` : `main_w-overlay_w-${m}`;
    const y = top ? `${m}` : `main_h-overlay_h-${m}`;
    steps.push(`[${index}:v]scale=${wmWidth}:-1,format=rgba,colorchannelmixer=aa=${Math.min(1, Math.max(0, opts.watermark.opacity))}[wm]`, `[${last}][wm]overlay=${x}:${y}:format=auto[out]`);
    last = "out";
  }
  args.push("-filter_complex", steps.join(";"), "-map", `[${last}]`, "-frames:v", "1", "-q:v", "3", "-pix_fmt", "yuvj420p", opts.outPath);
  return args;
}

// A caption file with the title card added as its last event.
export const withTitleCard = (ass: string, event: string): string => `${ass.replace(/\s*$/, "")}\n${event}\n`;
