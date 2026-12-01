// Whiteboard explainer scenes: the board's words are written by hand, left
// to right, with a marker pen that follows the stroke, and its underlines,
// circles, boxes and arrows are drawn on, in the brand's colours (dark ink
// and the accent, on an off-white board). Drawn with libass into the video's
// caption file: no extra tools, no AI. Kalam (bundled) writes English and
// Hindi. Pure: tested directly. Frames are 1080 wide (the app's vertical size).
import { writeTimes } from "./board-timing";
import { flowPulses } from "./boards";
import type { Board } from "./visual-plan";

export type WhiteboardTheme = { ink: string; accent: string; font: string; hindiFont: string };
type Theme = WhiteboardTheme;
export const WHITEBOARD_FONT = "Kalam";
export const WHITEBOARD_PAPER = "#FBFAF6";

const lum = (hex: string) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return 0;
  const n = parseInt(m[1], 16);
  const c = (v: number) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * c((n >> 16) & 255) + 0.7152 * c((n >> 8) & 255) + 0.0722 * c(n & 255);
};
const darken = (hex: string, by: number) => {
  const n = parseInt(hex.replace("#", "").slice(0, 6), 16);
  const f = (v: number) => Math.max(0, Math.round(v * (1 - by))).toString(16).padStart(2, "0");
  return `#${f((n >> 16) & 255)}${f((n >> 8) & 255)}${f(n & 255)}`;
};

// The brand's colours as whiteboard inks: its dark background colour as the
// writing ink (or a deep navy), and its accent darkened until it reads well
// on the white board.
export function whiteboardTheme(kit: { accent: string }): WhiteboardTheme {
  let accent = /^#?[0-9a-f]{6}$/i.test(kit.accent) ? (kit.accent.startsWith("#") ? kit.accent : `#${kit.accent}`) : "#1d9bd8";
  for (let i = 0; i < 6 && lum(accent) > 0.25; i++) accent = darken(accent, 0.15);
  // A deep navy marker reads as the brand's dark colour and stays legible.
  return { ink: "#13213a", accent, font: WHITEBOARD_FONT, hindiFont: WHITEBOARD_FONT };
}

const W = 1080;
const assColor = (hex: string) => {
  const n = parseInt(hex.replace("#", ""), 16);
  const h = (v: number) => v.toString(16).padStart(2, "0").toUpperCase();
  return `&H${h(n & 255)}${h((n >> 8) & 255)}${h((n >> 16) & 255)}&`;
};
const t = (s: number) => {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h}:${String(m).padStart(2, "0")}:${(s % 60).toFixed(2).padStart(5, "0")}`;
};
// Kalam: libass scales the line (winAscent+winDescent = 1594 units) to the size.
const EM = 1000 / 1594;
const KALAM: Record<string, number> = { a: 0.51, b: 0.567, c: 0.489, d: 0.539, e: 0.488, f: 0.435, g: 0.481, h: 0.563, i: 0.26, j: 0.26, k: 0.493, l: 0.266, m: 0.819, n: 0.554, o: 0.456, p: 0.538, q: 0.519, r: 0.362, s: 0.467, t: 0.451, u: 0.486, v: 0.422, w: 0.71, x: 0.474, y: 0.52, z: 0.48, " ": 0.385, ".": 0.237, ",": 0.262, "%": 0.991, "?": 0.608, "-": 0.531 };
const width = (text: string, size: number) => {
  let em = 0;
  for (const ch of text) em += KALAM[ch] ?? (/[A-Z]/.test(ch) ? 0.6 : /\d/.test(ch) ? 0.52 : /[ऀ-ॿ]/.test(ch) ? 0.42 : 0.5);
  return em * size * EM;
};
const fit = (text: string, max: number, room: number) => Math.min(max, Math.floor(room / Math.max(0.01, width(text, 1))));

// A marker pen, its tip at (0,0), leaning back to the lower right: three
// single-colour shapes (a colour change inside one drawing breaks it apart).
function penParts(): { tip: string; body: string; cap: string } {
  const rot = (x: number, y: number) => {
    const a = (-35 * Math.PI) / 180;
    return `${Math.round(x * Math.cos(a) - y * Math.sin(a))} ${Math.round(x * Math.sin(a) + y * Math.cos(a))}`;
  };
  return {
    tip: `m ${rot(0, 0)} l ${rot(-11, 30)} l ${rot(11, 30)}`,
    body: `m ${rot(-17, 30)} l ${rot(17, 30)} l ${rot(17, 200)} l ${rot(-17, 200)}`,
    cap: `m ${rot(-18, 160)} l ${rot(18, 160)} l ${rot(18, 206)} l ${rot(-18, 206)}`,
  };
}

// A filled dot of radius r, drawn from (0,0) to (2r,2r).
function dot(r: number): string {
  const k = Math.round(r * 0.5523);
  return `m 0 ${r} b 0 ${r - k} ${r - k} 0 ${r} 0 b ${r + k} 0 ${2 * r} ${r - k} ${2 * r} ${r} b ${2 * r} ${r + k} ${r + k} ${2 * r} ${r} ${2 * r} b ${r - k} ${2 * r} 0 ${r + k} 0 ${r}`;
}

export function whiteboardEvents(board: Board, opts: { start: number; end: number; theme: Theme; style?: string; cues?: (number | undefined)[] }): string[] {
  const { theme } = opts;
  const style = opts.style ?? "Cap";
  const ink = assColor(theme.ink);
  const accent = assColor(theme.accent);
  const out: string[] = [];
  const parts = penParts();
  const penAt = (t0: number, t1: number, x0: number, y0: number, x1: number, y1: number) => {
    for (const [shape, colour, layer] of [[parts.body, "&H3A3A3A&", 4], [parts.cap, accent, 5], [parts.tip, accent, 5]] as const) {
      out.push(`Dialogue: ${layer},${t(t0)},${t(t1)},${style},,0,0,0,,{\\an7\\move(${Math.round(x0)},${Math.round(y0)},${Math.round(x1)},${Math.round(y1)})\\p1\\bord0\\shad${layer === 4 ? 3 : 0}\\4a&H90&\\c${colour}}${shape}{\\p0}`);
    }
  };
  const ms = (s: number) => Math.round((s - opts.start) * 1000);
  const fontOf = (text: string) => (/[ऀ-ॿ]/.test(text) ? theme.hindiFont : theme.font);
  // Writes one line: revealed left to right between t0 and t1, the pen following.
  const write = (text: string, x: number, y: number, size: number, color: string, t0: number, t1: number, bold = true) => {
    const w = Math.ceil(width(text, size)) + 10;
    const top = Math.round(y - size * 0.75);
    const bottom = Math.round(y + size * 0.45);
    out.push(`Dialogue: 2,${t(opts.start)},${t(opts.end)},${style},,0,0,0,,{\\an4\\q2\\pos(${Math.round(x)},${Math.round(y)})\\fn${fontOf(text)}\\fs${size}\\b${bold ? 1 : 0}\\c${color}\\bord0\\shad0\\clip(${Math.round(x)},${top},${Math.round(x)},${bottom})\\t(${ms(t0)},${ms(t1)},\\clip(${Math.round(x)},${top},${Math.round(x + w)},${bottom}))}${text}`);
    penAt(t0, t1, x, y + size * 0.15, x + w, y + size * 0.15);
    return w;
  };
  // A shape drawn on by sweeping its reveal left to right.
  const sketch = (drawing: string, x0: number, y0: number, x1: number, y1: number, t0: number, t1: number, color: string, layer = 1) => {
    out.push(`Dialogue: ${layer},${t(opts.start)},${t(opts.end)},${style},,0,0,0,,{\\an7\\pos(0,0)\\p1\\bord0\\shad0\\c${color}\\clip(${x0},${y0},${x0},${y1})\\t(${ms(t0)},${ms(t1)},\\clip(${x0},${y0},${x1},${y1}))}${drawing}{\\p0}`);
    penAt(t0, t1, x0, (y0 + y1) / 2, x1, (y0 + y1) / 2);
  };
  // A slightly wobbly, hand-drawn line (a thin polygon).
  const line = (x0: number, y0: number, x1: number, y1: number, th: number) => {
    const n = 8;
    const pts: [number, number][] = [];
    for (let i = 0; i <= n; i++) pts.push([x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n + (i % 2 ? 1.5 : -1.5)]);
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy) || 1;
    const nx = (-dy / len) * (th / 2);
    const ny = (dx / len) * (th / 2);
    const a = pts.map(([x, y]) => `${Math.round(x + nx)} ${Math.round(y + ny)}`);
    const b = pts.reverse().map(([x, y]) => `${Math.round(x - nx)} ${Math.round(y - ny)}`);
    return `m ${a[0]} l ${[...a.slice(1), ...b].join(" l ")}`;
  };
  // A hand-drawn ring (outer one way, inner the other).
  const ring = (cx: number, cy: number, rx: number, ry: number, th: number) => {
    const pts = (r1: number, r2: number, dir: 1 | -1) => {
      const p: string[] = [];
      for (let i = 0; i <= 36; i++) {
        const a = (dir * i * Math.PI * 2) / 36;
        const wob = 1 + (i % 3 === 0 ? 0.015 : -0.01);
        p.push(`${Math.round(cx + Math.cos(a) * r1 * wob)} ${Math.round(cy + Math.sin(a) * r2 * wob)}`);
      }
      return `m ${p[0]} l ${p.slice(1).join(" l ")}`;
    };
    return `${pts(rx, ry, 1)} ${pts(rx - th, ry - th, -1)}`;
  };
  const rect = (x0: number, y0: number, x1: number, y1: number, th: number) => `${line(x0, y0, x1, y0, th)} ${line(x1, y0, x1, y1, th)} ${line(x1, y1, x0, y1, th)} ${line(x0, y1, x0, y0, th)}`;
  const arrow = (x: number, y0: number, y1: number) => `${line(x, y0, x, y1 - 18, 7)} m ${x - 22} ${y1 - 26} l ${x + 22} ${y1 - 26} l ${x} ${y1}`;

  const room = W - 2 * 100;
  // One thing written at a time, at a readable pace, each list point when
  // the voice reaches it, all finished before the screen changes (board-timing.ts).
  const cues = opts.cues ?? [];
  switch (board.type) {
    case "term": {
      const term = board.term;
      const size = fit(term, 230, room);
      const tw = width(term, size);
      const x = (W - tw) / 2;
      const [a, b, c] = writeTimes([term.length, 6, board.meaning.length], opts.start, opts.end);
      write(term, x, 640, size, ink, a[0], a[1]);
      sketch(line(x - 10, 640 + size * 0.42, x + tw + 10, 640 + size * 0.42, 13), Math.round(x - 12), Math.round(640 + size * 0.3), Math.round(x + tw + 14), Math.round(640 + size * 0.55), b[0], b[1], accent);
      const msize = fit(board.meaning, 110, room);
      const mw = width(board.meaning, msize);
      write(board.meaning, (W - mw) / 2, 640 + size * 0.95, msize, ink, c[0], c[1], false);
      break;
    }
    case "stat": {
      const size = fit(board.value, 380, room * 0.8);
      const vw = width(board.value, size);
      const [a, b, c] = writeTimes([board.value.length, 8, board.label.length], opts.start, opts.end);
      write(board.value, (W - vw) / 2, 620, size, accent, a[0], a[1]);
      sketch(ring(W / 2, 600, vw / 2 + 70, size * 0.5 + 40, 10), Math.round(W / 2 - vw / 2 - 80), Math.round(600 - size * 0.5 - 50), Math.round(W / 2 + vw / 2 + 80), Math.round(600 + size * 0.5 + 50), b[0], b[1], ink);
      const ls = fit(board.label, 104, room);
      write(board.label, (W - width(board.label, ls)) / 2, 620 + size * 0.9, ls, ink, c[0], c[1], false);
      break;
    }
    case "steps": {
      let y = 360;
      const title = board.title ?? "";
      const lengths = [...(title ? [title.length] : []), ...board.items.map((item) => item.length)];
      const times = writeTimes(lengths, opts.start, opts.end, {
        cues: [...(title ? [0] : []), ...board.items.map((_, i) => cues[i])],
        extra: [...(title ? [0] : []), ...board.items.map(() => 0.35)],
      });
      if (title) {
        const ts = fit(title, 130, room);
        const tw = width(title, ts);
        write(title, (W - tw) / 2, y, ts, accent, times[0][0], times[0][1]);
        y += 220;
      }
      board.items.forEach((item, i) => {
        const [t0, t1] = times[i + (title ? 1 : 0)];
        sketch(ring(160, y - 10, 54, 54, 8), 100, y - 70, 220, y + 50, t0, t0 + 0.15, accent);
        write(String(i + 1), 143, y, 92, accent, t0 + 0.16, t0 + 0.33);
        const s = fit(item, 100, W - 250 - 60);
        write(item, 245, y, s, ink, t0 + 0.35, Math.max(t0 + 0.6, t1), false);
        y += 200;
      });
      break;
    }
    case "flow": {
      // Up to six boxes; once an arrow is drawn, a dot keeps running down it
      // until the scene ends, like data moving through the steps.
      const n = board.items.length;
      const step = n >= 5 ? 240 : 270;
      const half = n >= 5 ? 58 : 70;
      let y = n >= 5 ? 300 : 340;
      const times = writeTimes(board.items.map((item) => item.length), opts.start, opts.end, { cues: board.items.map((_, i) => cues[i]), extra: board.items.map(() => 0.4) });
      board.items.forEach((item, i) => {
        const [t0, t1] = times[i];
        const s = fit(item, n >= 5 ? 100 : 120, room - 120);
        const tw = width(item, s);
        const bw = tw + 120;
        const x0 = Math.round((W - bw) / 2);
        sketch(rect(x0, y - half, x0 + bw, y + half, 7), x0 - 6, y - half - 6, x0 + bw + 6, y + half + 6, t0, t0 + 0.35, i === n - 1 ? accent : ink);
        write(item, (W - tw) / 2, y + 8, s, i === n - 1 ? accent : ink, t0 + 0.4, Math.max(t0 + 0.65, t1));
        // The arrow to the next box is drawn just before that box.
        if (i < n - 1) {
          const a0 = y + half + 10;
          const a1 = y + step - half - 10;
          const drawn = times[i + 1][0];
          sketch(arrow(W / 2, a0, a1), W / 2 - 26, a0 - 2, W / 2 + 26, a1 + 2, Math.max(t1, drawn - 0.25), drawn, accent);
          const r = 11;
          for (const [p0, p1] of flowPulses(drawn + 0.35 + (i % 3) * 0.3, opts.end)) {
            out.push(`Dialogue: 3,${t(p0)},${t(p1)},${style},,0,0,0,,{\\an7\\move(${Math.round(W / 2 - r)},${a0},${Math.round(W / 2 - r)},${a1 - 2 * r - 20})\\p1\\bord0\\shad0\\c${accent}\\fad(80,80)}${dot(r)}{\\p0}`);
          }
        }
        y += step;
      });
      break;
    }
    case "table": {
      // The grid is sketched, the headers written in the accent, then each
      // row written as the voice reaches it.
      const cols = board.columns.length;
      const n = board.rows.length;
      const x0 = 100;
      const colW = Math.floor(room / cols);
      const step = n >= 4 ? 170 : 200;
      const top = 420;
      const bottom = top + 70 + n * step;
      const header = board.columns.filter(Boolean).join(" ");
      const times = writeTimes([6, header.length, ...board.rows.map((r) => r.join(" ").length)], opts.start, opts.end, {
        cues: [0, 0, ...board.rows.map((_, i) => cues[i])],
        extra: [0, 0, ...board.rows.map(() => 0.3)],
      });
      const [g0, g1] = times[0];
      const grid = [line(x0, top + 60, x0 + room, top + 60, 7), ...Array.from({ length: cols - 1 }, (_, j) => line(x0 + (j + 1) * colW, top - 60, x0 + (j + 1) * colW, bottom - 40, 5))].join(" ");
      sketch(grid, x0 - 4, top - 64, x0 + room + 4, bottom - 36, g0, g1, ink);
      const [h0, h1] = times[1];
      board.columns.forEach((c, j) => {
        if (!c) return;
        const s = fit(c, 84, colW - 30);
        write(c, x0 + j * colW + (colW - width(c, s)) / 2, top, s, accent, h0 + ((h1 - h0) * j) / cols, h0 + ((h1 - h0) * (j + 1)) / cols);
      });
      board.rows.forEach((row, i) => {
        const [r0, r1] = times[i + 2];
        const y = top + 60 + (i + 1) * step - step / 2 + 20;
        const filled = row.filter(Boolean).length || 1;
        let k = 0;
        row.forEach((cell, j) => {
          if (!cell) return;
          const s = fit(cell, j === 0 ? 76 : 70, colW - 30);
          write(cell, x0 + j * colW + (colW - width(cell, s)) / 2, y, s, j === 0 ? accent : ink, r0 + ((r1 - r0) * k) / filled, r0 + ((r1 - r0) * (k + 1)) / filled, j === 0);
          k += 1;
        });
      });
      break;
    }
    case "math": {
      const size = fit(board.expression, 170, room);
      const ew = width(board.expression, size);
      const [a, b, c] = writeTimes([board.expression.length, 6, ...(board.note ? [board.note.length] : [])], opts.start, opts.end);
      write(board.expression, (W - ew) / 2, 620, size, ink, a[0], a[1]);
      sketch(line((W - ew) / 2 - 10, 620 + size * 0.42, (W + ew) / 2 + 10, 620 + size * 0.42, 12), Math.round((W - ew) / 2 - 12), Math.round(620 + size * 0.3), Math.round((W + ew) / 2 + 14), Math.round(620 + size * 0.55), b[0], b[1], accent);
      if (board.note && c) {
        const ns = fit(board.note, 96, room);
        write(board.note, (W - width(board.note, ns)) / 2, 620 + size * 1.0, ns, accent, c[0], c[1], false);
      }
      break;
    }
    case "compare": {
      const colX = [100, 580];
      // In order: the dividing line, the left side (title, points), "VS",
      // the right side (title, points).
      const sides = [board.left, board.right];
      const lengths = [4, ...sides.flatMap((side, c) => [side.title.length, ...side.points.map((p) => p.length + 2), ...(c === 0 ? [2] : [])])];
      const times = writeTimes(lengths, opts.start, opts.end);
      let k = 0;
      const next = () => times[k++];
      // "VS" sits in a ring at the top of the dividing line, where nothing
      // else is drawn: the line never runs through the letters, and long
      // points on either side never touch it.
      const vsSize = 68;
      // Every point on the board in one size (the size the longest needs).
      const pointSize = Math.min(...[board.left, board.right].flatMap((side) => side.points.map((p) => fit(`• ${p}`, 84, 420))), 84);
      const vsW = width("VS", vsSize);
      const vsMid = 262;
      const [d0, d1] = next();
      sketch(line(540, 330, 540, 1050, 7), 532, 320, 548, 1060, d0, d1, ink);
      sides.forEach((side, c) => {
        const ts = fit(side.title, 104, 400);
        const tw = width(side.title, ts);
        const x = colX[c] + (400 - tw) / 2;
        const [t0, t1] = next();
        write(side.title, x, 400, ts, c === 1 ? accent : ink, t0, Math.max(t0 + 0.4, t1 - 0.2));
        sketch(line(x, 440, x + tw, 440, 8), Math.round(x - 4), 428, Math.round(x + tw + 4), 452, Math.max(t0 + 0.4, t1 - 0.2), t1, c === 1 ? accent : ink);
        side.points.forEach((p, j) => {
          const [p0, p1] = next();
          write(`• ${p}`, colX[c] + 10, 560 + j * 130, pointSize, ink, p0, p1, false);
        });
        if (c === 0) {
          const [v0, v1] = next();
          sketch(ring(540, vsMid, 62, 54, 6), 472, vsMid - 60, 608, vsMid + 60, v0, v0 + (v1 - v0) * 0.4, accent);
          write("VS", Math.round(540 - vsW / 2), vsMid + Math.round(vsSize * 0.15), vsSize, accent, v0 + (v1 - v0) * 0.45, v1);
        }
      });
      break;
    }
  }
  return out;
}
