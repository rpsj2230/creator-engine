// Teacher-style explainer boards: drawn on the brand's background in the
// part of the frame above the captions, each part appearing as the voice
// gets to it (a number pops in, then what it means; steps one by one; a
// flow with arrows; two sides compared). Pure ASS events, added to the
// video's caption file for the scene's time span, so the worker draws them
// with the same fonts and no extra tools. Tested directly.
import { assColor, assText } from "./slides";
import { DISPLAY_FONT, displayWidth, fitDisplay, onColor } from "./cover";
import type { Board } from "./visual-plan";

export type BoardTheme = { accent: string; text: string; font: string; hindiFont?: string };

// Hindi words are drawn in the Hindi font (the display font has no Hindi
// letters), a little smaller, without letter spacing, wrapping when needed.
const DEVANAGARI = /[\u0900-\u097F]/;
function withHindiFont(event: string, theme: BoardTheme): string {
  const text = event.slice(event.lastIndexOf("}") + 1);
  if (!DEVANAGARI.test(text)) return event;
  const hindi = theme.hindiFont ?? "Noto Sans Devanagari";
  return event
    .replace(new RegExp(`\\\\fn(${DISPLAY_FONT}|${theme.font})`, "g"), `\\fn${hindi}\\b1`)
    .replace(/\\fsp\d+/g, "\\fsp0")
    .replace(/\\q2/g, "\\q0")
    .replace(/\\fs(\d+)/g, (_, n: string) => `\\fs${Math.round(Number(n) * 0.72)}`);
}
type Frame = { width: number; height: number };

// The board area: from below the top edge to above the captions, as shares of the height.
export const BOARD_AREA = { top: 0.13, bottom: 0.565 } as const;
// On a landscape frame: most of the height, above captions near the bottom.
export const LANDSCAPE_BOARD_AREA = { top: 0.12, bottom: 0.74 } as const;
// With the owner as presenter: a little higher and smaller, so the owner's
// circle fits between the board and the captions (see circleLayout). On a
// landscape frame the board keeps its height and moves into the part of the
// width the circle leaves free (presenterBoardArea in presenter-core.ts).
export const PRESENTER_BOARD_AREA = { top: 0.13, bottom: 0.44 } as const;
export type BoardArea = { top: number; bottom: number; left?: number; right?: number };
const SIDE = 90;

export function assTime(seconds: number): string {
  const s = Math.max(0, seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${h}:${String(m).padStart(2, "0")}:${sec.toFixed(2).padStart(5, "0")}`;
}

const fit = (text: string, max: number, width: number) => Math.max(40, Math.min(max, fitDisplay(text, width)));

function circle(cx: number, cy: number, r: number): string {
  const k = Math.round(r * 0.5523);
  return `m ${cx - r} ${cy} b ${cx - r} ${cy - k} ${cx - k} ${cy - r} ${cx} ${cy - r} b ${cx + k} ${cy - r} ${cx + r} ${cy - k} ${cx + r} ${cy} b ${cx + r} ${cy + k} ${cx + k} ${cy + r} ${cx} ${cy + r} b ${cx - k} ${cy + r} ${cx - r} ${cy + k} ${cx - r} ${cy}`;
}

function box(cx: number, cy: number, w: number, h: number, r: number): string {
  const x0 = Math.round(cx - w / 2);
  const y0 = Math.round(cy - h / 2);
  const x1 = x0 + Math.round(w);
  const y1 = y0 + Math.round(h);
  const k = Math.round(r);
  return `m ${x0 + k} ${y0} l ${x1 - k} ${y0} b ${x1} ${y0} ${x1} ${y0} ${x1} ${y0 + k} l ${x1} ${y1 - k} b ${x1} ${y1} ${x1} ${y1} ${x1 - k} ${y1} l ${x0 + k} ${y1} b ${x0} ${y1} ${x0} ${y1} ${x0} ${y1 - k} l ${x0} ${y0 + k} b ${x0} ${y0} ${x0} ${y0} ${x0 + k} ${y0}`;
}

// The same rounded box drawn the other way round: inside another box it
// cuts a hole (shapes are filled where the windings do not cancel out).
function boxReversed(cx: number, cy: number, w: number, h: number, r: number): string {
  const x0 = Math.round(cx - w / 2);
  const y0 = Math.round(cy - h / 2);
  const x1 = x0 + Math.round(w);
  const y1 = y0 + Math.round(h);
  const k = Math.round(r);
  return `m ${x0 + k} ${y0} b ${x0} ${y0} ${x0} ${y0} ${x0} ${y0 + k} l ${x0} ${y1 - k} b ${x0} ${y1} ${x0} ${y1} ${x0 + k} ${y1} l ${x1 - k} ${y1} b ${x1} ${y1} ${x1} ${y1} ${x1} ${y1 - k} l ${x1} ${y0 + k} b ${x1} ${y0} ${x1} ${y0} ${x1 - k} ${y0} l ${x0 + k} ${y0}`;
}

// A thin outline of a rounded box: the outer shape with the inner cut out.
function outline(cx: number, cy: number, w: number, h: number, r: number, t: number): string {
  return `${box(cx, cy, w, h, r)} ${boxReversed(cx, cy, w - 2 * t, h - 2 * t, Math.max(0, r - t))}`;
}

function arrowDown(cx: number, y0: number, y1: number): string {
  const head = Math.min(30, (y1 - y0) * 0.5);
  return `m ${cx - 6} ${y0} l ${cx + 6} ${y0} l ${cx + 6} ${y1 - head} l ${cx + 24} ${y1 - head} l ${cx} ${y1} l ${cx - 24} ${y1 - head} l ${cx - 6} ${y1 - head}`;
}

// The moments a dot travels along a drawn arrow: one pass every 0.9 seconds
// from when the arrow is drawn until the scene ends (at most 40 passes).
export function flowPulses(from: number, end: number, every = 0.9, pass = 0.7): [number, number][] {
  const out: [number, number][] = [];
  for (let t = from; t + 0.2 < end && out.length < 40; t += every) out.push([Number(t.toFixed(2)), Number(Math.min(end, t + pass).toFixed(2))]);
  return out;
}

// Code is drawn in DejaVu Sans Mono (installed with the worker's ffmpeg):
// each character advances 0.602 of the font size.
export const CODE_FONT = "DejaVu Sans Mono";
const CODE_ADVANCE = 0.602;
const CODE_KEYWORDS = new Set("def return for in if elif else while import from as with try except finally class pass break continue lambda yield and or not is None True False async await raise global".split(" "));

// One line of code as caption text: braces escaped, a backslash drawn as a
// look-alike (libass would read it as a command), the indentation kept as
// hard spaces, and keywords, strings and comments coloured.
export function codeText(line: string, colors: { accent: string; text: string }): string {
  const STRING = "&HA1E3A6&";
  const COMMENT = "&H9C847F&";
  const esc = (t: string) => t.replace(/\\/g, "\u2216").replace(/\{/g, "\\{").replace(/\}/g, "\\}");
  const indent = line.match(/^ */)?.[0].length ?? 0;
  let out = "\\h".repeat(indent);
  let rest = line.slice(indent);
  const paint = (text: string, color: string) => (out += `{\\c${color}}${esc(text)}{\\c${colors.text}}`);
  while (rest.length > 0) {
    const comment = /^#.*/.exec(rest);
    if (comment) {
      paint(comment[0], COMMENT);
      break;
    }
    const str = /^(f|r|b)?("([^"\\]|\\.)*"?|'([^'\\]|\\.)*'?)/.exec(rest);
    if (str) {
      paint(str[0], STRING);
      rest = rest.slice(str[0].length);
      continue;
    }
    const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest);
    if (word) {
      if (CODE_KEYWORDS.has(word[0])) paint(word[0], colors.accent);
      else out += esc(word[0]);
      rest = rest.slice(word[0].length);
      continue;
    }
    out += esc(rest[0] === " " ? " " : rest[0]);
    rest = rest.slice(1);
  }
  return out;
}

export function boardEvents(board: Board, opts: { start: number; end: number; frame: Frame; theme: BoardTheme; style?: string; cues?: (number | undefined)[]; area?: BoardArea }): string[] {
  const { width: W, height: H } = opts.frame;
  // Laid out for the vertical frame; on a landscape frame (a long YouTube
  // video) the same board is scaled to the height and centred, with a wider
  // text area, above the captions near the bottom.
  const landscape = W > H;
  // A smaller area (a presenter video) shrinks the whole board to fit it; on
  // a landscape frame it may also take only part of the width.
  const area: BoardArea = landscape ? { ...LANDSCAPE_BOARD_AREA, left: opts.area?.left, right: opts.area?.right } : (opts.area ?? BOARD_AREA);
  const normal = BOARD_AREA.bottom - BOARD_AREA.top;
  const k = landscape ? (H * (area.bottom - area.top)) / (1920 * normal) : (W / 1080) * Math.min(1, (area.bottom - area.top) / normal);
  const px = (n: number) => Math.round(n * k);
  const style = opts.style ?? "Cap";
  const accent = assColor(opts.theme.accent);
  const white = assColor(opts.theme.text);
  const onAccent = assColor(onColor(opts.theme.accent));
  const black = "&H000000&";
  const top = H * area.top;
  const bottom = H * area.bottom;
  const mid = (top + bottom) / 2;
  // The part of the width the board may use (all of it, unless a presenter's
  // circle has a column of its own beside a landscape board).
  const regionLeft = landscape ? Math.round(W * Math.max(0, Math.min(0.5, area.left ?? 0))) : 0;
  const regionRight = landscape ? Math.round(W * Math.max(0.5, Math.min(1, area.right ?? 1))) : W;
  const regionW = regionRight - regionLeft;
  const cx = Math.round((regionLeft + regionRight) / 2);
  const dur = Math.max(0.8, opts.end - opts.start);
  // When each part appears: spread over the first part of the scene.
  const at = (i: number, n: number) => opts.start + 0.15 + (n <= 1 ? 0 : i * Math.min(1.6, (dur * 0.7) / n));
  // A list's point appears when the voice reaches it, when that is known.
  const cueOr = (i: number, n: number) => {
    const cue = opts.cues?.[i];
    return cue !== undefined && Number.isFinite(cue) ? Math.min(opts.end - 0.8, opts.start + cue) : at(i, n);
  };
  const out: string[] = [];
  // Wrapped text keeps to the board's width (the middle of a landscape frame).
  const avail = landscape ? Math.min(regionW - 2 * px(SIDE), Math.round(W * 0.72)) : W - 2 * px(SIDE);
  // Where the board's left and right edges are (the side margin on a phone frame).
  const left = Math.round(cx - avail / 2);
  const right = left + avail;
  const ev = (layer: number, from: number, body: string, margins: [number, number] = [left, W - right]) =>
    out.push(`Dialogue: ${layer},${assTime(from)},${assTime(opts.end)},${style},,${margins[0]},${margins[1]},0,,${body}`);
  const fade = "\\fad(220,180)";
  const pop = "\\fscx72\\fscy72\\t(0,260,\\fscx100\\fscy100)";
  const big = (size: number, color: string, extra = "") => `\\fn${DISPLAY_FONT}\\fs${size}\\fsp2\\b0\\c${color}\\bord${Math.max(3, Math.round(size * 0.03))}\\3c${black}\\shad${Math.max(3, Math.round(size * 0.04))}\\4c${black}\\4a&H60&${extra}`;
  const body = (size: number, color: string) => `\\fn${opts.theme.font}\\fs${size}\\b1\\c${color}\\bord${Math.max(3, Math.round(size * 0.06))}\\3c${black}\\shad2\\4c${black}\\4a&H70&`;
  const draw = (color: string, alpha = "&H00&") => `\\an7\\pos(0,0)\\p1\\bord0\\shad0\\c${color}\\1a${alpha}`;

  // A faint grid behind every board, like squared paper.
  const grid: string[] = [];
  // (Across the board's part of the width: all of it, except beside a presenter's circle.)
  for (let x = regionLeft + px(60); x < regionRight; x += px(120)) grid.push(`m ${x} ${Math.round(top - px(60))} l ${x + 2} ${Math.round(top - px(60))} l ${x + 2} ${Math.round(bottom + px(40))} l ${x} ${Math.round(bottom + px(40))}`);
  for (let y = Math.round(top - px(60)); y < bottom + px(40); y += px(120)) grid.push(`m ${regionLeft} ${y} l ${regionRight} ${y} l ${regionRight} ${y + 2} l ${regionLeft} ${y + 2}`);
  ev(0, opts.start, `{${draw("&HFFFFFF&", "&HE8&")}${fade}}${grid.join(" ")}{\\p0}`);

  switch (board.type) {
    case "stat": {
      const value = board.value.toUpperCase();
      const size = Math.min(px(420), fit(value, px(420), avail));
      const vy = Math.round(mid - px(90));
      ev(2, at(0, 2), `{\\an5\\q2\\pos(${cx},${vy})${fade}${pop}${big(size, accent)}}${assText(value)}`);
      ev(1, at(0, 2), `{${draw(accent)}${fade}}${box(cx, vy + Math.round(size * 0.43), px(240), px(12), px(6))}{\\p0}`);
      ev(2, at(1, 2), `{\\an8\\q0\\pos(${cx},${Math.round(vy + size * 0.53)})${fade}${body(px(70), white)}}${assText(board.label)}`);
      break;
    }
    case "term": {
      const term = board.term.toUpperCase();
      // A long video's chapter card: "CHAPTER 2" in the accent box, its title
      // large beneath (no "in plain words" label).
      if (/^CHAPTER \d+$/.test(term)) {
        const size = Math.min(px(120), fit(term, px(120), avail - px(80)));
        const ty = Math.round(mid - px(140));
        const w = displayWidth(term, size) + px(70);
        ev(1, at(0, 2), `{${draw(accent)}${fade}${pop}}${box(cx, ty, w, size * 0.72, px(16))}{\p0}`);
        ev(2, at(0, 2), `{\\an5\\q2\\pos(${cx},${Math.round(ty - size * 0.06)})${fade}${pop}\\fn${DISPLAY_FONT}\\fs${size}\\fsp2\\b0\\c${onAccent}\\bord0\\shad0}${assText(term)}`);
        const title = board.meaning.toUpperCase();
        const titleSize = Math.min(px(170), fit(title, px(170), avail));
        ev(2, at(0, 2) + 0.25, `{\\an8\\q0\\pos(${cx},${Math.round(ty + size * 0.6)})${fade}${big(titleSize, white)}}${assText(title)}`);
        break;
      }
      const size = Math.min(px(150), fit(term, px(150), avail - px(80)));
      const ty = Math.round(mid - px(110));
      ev(2, at(0, 3), `{\\an5\\q2\\pos(${cx},${Math.round(ty - size * 0.75 - px(40))})${fade}${big(px(56), accent, "\\fsp6")}}IN PLAIN WORDS`);
      const w = displayWidth(term, size) + px(70);
      ev(1, at(0, 3), `{${draw(accent)}${fade}${pop}}${box(cx, ty, w, size * 0.72, px(16))}{\\p0}`);
      ev(2, at(0, 3), `{\\an5\\q2\\pos(${cx},${Math.round(ty - size * 0.06)})${fade}${pop}\\fn${DISPLAY_FONT}\\fs${size}\\fsp2\\b0\\c${onAccent}\\bord0\\shad0}${assText(term)}`);
      ev(2, at(1, 2), `{\\an8\\q0\\pos(${cx},${Math.round(ty + size * 0.55)})${fade}${body(px(64), white)}}${assText(board.meaning)}`);
      break;
    }
    case "steps": {
      const n = board.items.length;
      const rowH = px(n >= 4 ? 150 : 175);
      const titleH = board.title ? px(110) : 0;
      let y = Math.round(mid - (n * rowH + titleH) / 2 + titleH);
      if (board.title) ev(2, at(0, n + 1), `{\\an5\\q2\\pos(${cx},${y - px(85)})${fade}${big(px(74), accent, "\\fsp3")}}${assText(board.title.toUpperCase())}`);
      board.items.forEach((item, i) => {
        const t = cueOr(i, n);
        const r = px(46);
        const nx = left + r;
        const ry = y + Math.round(rowH / 2);
        ev(1, t, `{${draw(accent)}${fade}${pop}}${circle(nx, ry, r)}{\\p0}`);
        ev(2, t, `{\\an5\\q2\\pos(${nx},${ry - px(4)})${fade}${pop}\\fn${DISPLAY_FONT}\\fs${px(64)}\\b0\\c${onAccent}\\bord0\\shad0}${i + 1}`);
        ev(2, t, `{\\an4\\q0\\pos(${nx + r + px(30)},${ry})${fade}${body(px(n >= 4 ? 52 : 58), white)}}${assText(item)}`, [nx + r + px(30), W - right]);
        y += rowH;
      });
      break;
    }
    case "flow": {
      // Up to six boxes, one under another. Each arrow is drawn as the voice
      // reaches the next box, then small dots keep travelling down it until
      // the scene ends, like data flowing through the pipeline.
      const n = board.items.length;
      const boxH = px(n >= 5 ? 88 : n >= 4 ? 130 : 150);
      const gap = px(n >= 5 ? 58 : n >= 4 ? 70 : 90);
      const maxLabel = px(n >= 5 ? 58 : 78);
      const total = n * boxH + (n - 1) * gap;
      let y = Math.round(mid - total / 2);
      board.items.forEach((item, i) => {
        const t = cueOr(i, n);
        const label = item.toUpperCase();
        const size = Math.min(maxLabel, fit(label, maxLabel, avail - px(120)));
        const w = Math.min(avail, displayWidth(label, size) + px(120));
        const cy = y + Math.round(boxH / 2);
        ev(1, t, `{${draw(i === n - 1 ? accent : "&H241A10&", i === n - 1 ? "&H00&" : "&H30&")}${fade}${pop}}${box(cx, cy, w, boxH, px(22))}{\\p0}`);
        if (i < n - 1) ev(1, t, `{${draw(accent)}${fade}${pop}}${outline(cx, cy, w, boxH, px(22), px(5))}{\\p0}`);
        ev(2, t, `{\\an5\\q2\\pos(${cx},${cy - px(4)})${fade}${pop}\\fn${DISPLAY_FONT}\\fs${size}\\fsp2\\b0\\c${i === n - 1 ? onAccent : white}\\bord0\\shad0}${assText(label)}`);
        if (i < n - 1) {
          const drawnAt = cueOr(i + 1, n) - 0.1;
          const y0 = y + boxH + px(10);
          const y1 = y + boxH + gap - px(10);
          ev(1, drawnAt, `{${draw(accent)}${fade}}${arrowDown(cx, y0, y1)}{\\p0}`);
          // Each arrow's dots start a little after the one above, so they read as one stream.
          for (const [from, to] of flowPulses(drawnAt + 0.35 + (i % 3) * 0.3, opts.end)) {
            out.push(`Dialogue: 3,${assTime(from)},${assTime(to)},${style},,0,0,0,,{\\an7\\move(0,${y0 - px(9)},0,${y1 - px(20)})\\p1\\bord0\\shad0\\c${white}\\fad(80,80)}${circle(cx, px(9), px(9))}{\\p0}`);
          }
        }
        y += boxH + gap;
      });
      break;
    }
    case "compare": {
      const colW = Math.round((avail - px(80)) / 2);
      const lx = left + Math.round(colW / 2);
      const rx = right - Math.round(colW / 2);
      const ty = Math.round(top + px(150));
      const side = (x: number, title: string, points: string[], fill: string, ink: string, from: number, margins: [number, number]) => {
        const label = title.toUpperCase();
        const size = Math.min(px(70), fit(label, px(70), colW - px(40)));
        ev(1, from, `{${draw(fill)}${fade}${pop}}${box(x, ty, colW, px(120), px(18))}{\\p0}`);
        ev(2, from, `{\\an5\\q2\\pos(${x},${ty - px(3)})${fade}${pop}\\fn${DISPLAY_FONT}\\fs${size}\\fsp2\\b0\\c${ink}\\bord0\\shad0}${assText(label)}`);
        points.forEach((p, i) => ev(2, from + 0.35 + i * 0.5, `{\\an8\\q0\\pos(${x},${ty + px(100) + i * px(140)})${fade}${body(px(52), white)}}${assText(p)}`, margins));
      };
      side(lx, board.left.title, board.left.points, "&HFFFFFF&", "&H20130B&", at(0, 3), [left - px(10), W - left - colW - px(10)]);
      // Small enough to sit in the gap between the two title boxes.
      ev(2, at(1, 3), `{\\an5\\q2\\pos(${cx},${ty})${fade}${pop}${big(Math.min(px(56), Math.round(px(80) * 0.7)), accent)}}VS`);
      side(rx, board.right.title, board.right.points, accent, onAccent, at(1, 3) + 0.2, [right - colW - px(10), W - right - px(10)]);
      break;
    }
    case "table": {
      // A header row in the accent colour, then each row sliding in as the
      // voice reaches it; the first column (the row names) a little bolder.
      const cols = board.columns.length;
      const n = board.rows.length;
      const colW = Math.floor(avail / cols);
      const headH = px(104);
      const rowH = px(n >= 4 ? 118 : 136);
      const total = headH + px(14) + n * (rowH + px(12));
      let y = Math.round(mid - total / 2);
      const t0 = at(0, n + 1);
      const colX = (j: number) => left + j * colW + Math.round(colW / 2);
      ev(1, t0, `{${draw(accent)}${fade}${pop}}${box(cx, y + Math.round(headH / 2), avail, headH, px(18))}{\\p0}`);
      board.columns.forEach((c, j) => {
        if (!c) return;
        const label = c.toUpperCase();
        const size = Math.min(px(54), fit(label, px(54), colW - px(36)));
        ev(2, t0, `{\\an5\\q2\\pos(${colX(j)},${y + Math.round(headH / 2) - px(3)})${fade}${pop}\\fn${DISPLAY_FONT}\\fs${size}\\fsp2\\b0\\c${onAccent}\\bord0\\shad0}${assText(label)}`);
      });
      y += headH + px(14);
      board.rows.forEach((row, i) => {
        const t = Math.max(t0 + 0.35, cueOr(i, n));
        const cy = y + Math.round(rowH / 2);
        ev(1, t, `{${draw("&H241A10&", "&H30&")}${fade}}${box(cx, cy, avail, rowH, px(16))}{\\p0}`);
        ev(1, t, `{${draw(accent)}${fade}}${outline(cx, cy, avail, rowH, px(16), px(3))}{\\p0}`);
        row.forEach((cell, j) => {
          if (!cell) return;
          const size = Math.min(px(j === 0 ? 50 : 46), fit(cell, px(j === 0 ? 50 : 46), colW - px(36)));
          ev(2, t + 0.08 * j, `{\\an5\\q2\\pos(${colX(j)},${cy - px(2)})${fade}${pop}\\fn${DISPLAY_FONT}\\fs${size}\\fsp1\\b0\\c${j === 0 ? accent : white}\\bord0\\shad0}${assText(cell)}`);
        });
        y += rowH + px(12);
      });
      break;
    }
    case "code": {
      // A dark editor window: a title bar with three dots and the piece's
      // name, then the lines in a monospace font, each appearing as the voice
      // gets to it, the newest marked by an accent bar at its left.
      const lines = board.lines;
      const n = lines.length;
      const longest = Math.max(12, ...lines.map((l) => l.length));
      const barH = px(78);
      const pad = px(46);
      const areaH = bottom - top;
      const size = Math.max(px(26), Math.min(px(52), Math.floor((avail - 2 * pad) / (longest * CODE_ADVANCE)), Math.floor((areaH - barH - 2 * pad) / (n * 1.45))));
      const lineH = Math.round(size * 1.45);
      const panelH = barH + 2 * pad + n * lineH;
      const y0 = Math.round(mid - panelH / 2);
      const t0 = at(0, n + 1);
      ev(1, t0, `{${draw("&H2E1E1E&", "&H10&")}${fade}}${box(cx, y0 + panelH / 2, avail, panelH, px(22))}{\\p0}`);
      ev(1, t0, `{${draw(accent)}${fade}}${outline(cx, y0 + panelH / 2, avail, panelH, px(22), px(3))}{\\p0}`);
      ["&H5F56FF&", "&H2EBDFF&", "&H3FC927&"].forEach((c, i) => ev(2, t0, `{${draw(c)}${fade}}${circle(left + px(44) + i * px(40), y0 + Math.round(barH / 2), px(12))}{\\p0}`));
      if (board.title) ev(2, t0, `{\\an4\\q2\\pos(${left + px(170)},${y0 + Math.round(barH / 2)})${fade}\\fn${DISPLAY_FONT}\\fs${px(40)}\\fsp2\\b0\\c${accent}\\bord0\\shad0}${assText(board.title.toUpperCase())}`);
      ev(1, t0, `{${draw("&HFFFFFF&", "&HE0&")}${fade}}${box(cx, y0 + barH, avail - px(6), px(2), 0)}{\\p0}`);
      const times = lines.map((_, i) => Math.max(t0 + 0.3, cueOr(i, n)));
      lines.forEach((line, i) => {
        const y = y0 + barH + pad + i * lineH + Math.round(lineH / 2);
        const x = left + pad;
        ev(2, times[i], `{\\an4\\q2\\pos(${x},${y})${fade}\\fn${CODE_FONT}\\fs${size}\\b0\\c${white}\\bord0\\shad0}${codeText(line, { accent, text: white })}`, [x, W - right]);
        const until = i < n - 1 ? times[i + 1] : opts.end;
        out.push(`Dialogue: 1,${assTime(times[i])},${assTime(until)},${style},,0,0,0,,{${draw(accent)}\\fad(120,120)}${box(left + px(18), y, px(8), lineH - px(10), px(4))}{\\p0}`);
      });
      break;
    }
    case "math": {
      const expr = board.expression;
      const size = Math.min(px(150), fit(expr.toUpperCase(), px(150), avail));
      const coloured = assText(expr)
        .split(/(\s*[=≈×÷+−-]\s*)/)
        .map((part) => (/^\s*[=≈×÷+−-]\s*$/.test(part) ? `{\\c${accent}}${part}{\\c${white}}` : part))
        .join("");
      ev(2, at(0, 2), `{\\an5\\q2\\pos(${cx},${Math.round(mid - px(60))})${fade}${pop}${big(size, white)}}${coloured}`);
      if (board.note) ev(2, at(1, 2), `{\\an8\\q0\\pos(${cx},${Math.round(mid + size * 0.5)})${fade}${body(px(58), white)}\\1a&H30&}${assText(board.note)}`);
      break;
    }
  }
  return out.map((e) => withHindiFont(e, opts.theme));
}
