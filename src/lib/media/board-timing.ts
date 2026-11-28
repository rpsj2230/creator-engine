// When each part of an explainer board is written, so a viewer can read it:
// - one thing at a time (one pen), never several lines at once;
// - each line written at a readable pace for its length;
// - a list's points written as the voice reaches them ("One: …", "Two: …"):
//   the board stays on screen through the sentences that explain its
//   points, instead of listing them all at once and moving on;
// - everything finished, with a moment to read it, before the screen changes.
// Pure: the rules are tested directly.

import type { Board } from "./visual-plan";

// Writing speed for a line of handwriting: about 15 characters a second.
const PER_CHAR = 0.065;
const MIN_WRITE = 0.6;
const MAX_WRITE = 2.4;
// The shortest a line may be written in when the time is short.
const FLOOR_WRITE = 0.4;
// A breath between two lines, and the time to read the finished board.
const GAP = 0.3;
const HOLD = 0.9;

export const writeSeconds = (chars: number) => Math.min(MAX_WRITE, Math.max(MIN_WRITE, chars * PER_CHAR));

// Start and end of writing each part (seconds on the video's clock), in order,
// one after the other. `cues` are the moments (seconds after `start`) the
// voice reaches each part, when known: a part is not written before its cue.
// `extra` is time a part needs besides its words (a numbered ring, a box).
export function writeTimes(lengths: number[], start: number, end: number, opts: { cues?: (number | undefined)[]; extra?: number[] } = {}): [number, number][] {
  const n = lengths.length;
  if (n === 0) return [];
  const room = Math.max(0.5, end - HOLD - start);
  const extra = lengths.map((_, i) => opts.extra?.[i] ?? 0);
  let need = lengths.map((len, i) => writeSeconds(len) + extra[i]);
  // Too little time even back to back: every part written faster (never at once).
  const total = need.reduce((a, b) => a + b, 0) + GAP * (n - 1);
  if (total > room) {
    const gapRoom = Math.max(0, room - need.reduce((a, b) => a + b, 0));
    const gap = Math.min(GAP, gapRoom / Math.max(1, n - 1));
    const left = room - gap * (n - 1);
    const scale = left / need.reduce((a, b) => a + b, 0);
    need = need.map((d, i) => Math.max(FLOOR_WRITE + extra[i] * 0.5, d * scale));
  }
  // Without cues, the parts are spread over the scene (each starts in its own
  // share of the time), so the board builds up as the voice goes on.
  const slot = room / n;
  const out: [number, number][] = [];
  let free = start;
  for (let i = 0; i < n; i++) {
    const cue = opts.cues?.[i];
    const wanted = cue !== undefined && Number.isFinite(cue) ? start + cue : start + 0.15 + i * slot;
    const t0 = Math.max(wanted, free);
    // A part does not run into the next one's cue.
    const nextCue = opts.cues?.[i + 1];
    const limit = nextCue !== undefined && Number.isFinite(nextCue) ? start + nextCue - GAP : Infinity;
    const d = Math.max(FLOOR_WRITE, Math.min(need[i], limit - t0));
    out.push([t0, t0 + d]);
    free = t0 + d + GAP;
  }
  // Whatever happens, the last part is finished before the hold at the end.
  const last = out[n - 1][1];
  const finish = end - HOLD * 0.6;
  if (last > finish) {
    const shift = last - finish;
    const first = out[0][0];
    const span = last - first;
    const k = span > 0 ? Math.max(0.2, (span - shift) / span) : 1;
    return out.map(([a, b]) => [first + (a - first) * k, first + (b - first) * k]);
  }
  return out;
}

const NUMBER_WORDS = ["one", "two", "three", "four", "five", "six", "seven", "eight"];
const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth"];
const STOP = new Set("the and for with your you that this from have what when then they them their into about before after just only more most also each every".split(" "));
const words = (text: string) => new Set(text.toLowerCase().split(/[^a-z0-9ऀ-ॿ]+/).filter((w) => w.length >= 4 && !STOP.has(w)).map((w) => w.replace(/(ing|ed|es|s)$/, "")));

// Whether a sentence starts point k (1-based): "Two: …", "Second, …",
// "Step 2 …", "2. …", or shares a meaningful word with the point's text.
export function startsPoint(narration: string, k: number, item: string): boolean {
  const head = narration.trim().toLowerCase().slice(0, 40);
  const n = NUMBER_WORDS[k - 1];
  const o = ORDINALS[k - 1];
  if (n && new RegExp(`^(and\\s+)?(${n}|${o})\\b`).test(head)) return true;
  if (new RegExp(`^(step\\s+)?${k}\\s*[.):,-]`).test(head)) return true;
  const mine = words(item);
  if (mine.size === 0) return false;
  for (const w of words(narration)) if (mine.has(w)) return true;
  return false;
}

type ListScene = { seconds: number; narration?: string; caption?: string; mediaAssetId?: string | null; visual?: { kind: string; board?: Board } | null };

export function listItems(board: Board): string[] {
  if (board.type === "steps" || board.type === "flow") return board.items;
  // A table's rows appear as the voice reaches each one (named by its first cell).
  if (board.type === "table") return board.rows.map((r) => r.find(Boolean) ?? "");
  return [];
}

// A list board stays on screen through the sentences that go through its
// points: its scene is joined with those that follow, up to the last point
// the voice reaches (never past another board or the owner's own media, and
// never longer than `maxSeconds`). Returns the new scenes and, for each
// board scene kept, the moment (seconds from its start) each point is said.
export function spanListBoards<T extends ListScene>(scenes: T[], maxSeconds = 26): { scenes: T[]; cues: Map<number, (number | undefined)[]> } {
  const out: T[] = [];
  const cues = new Map<number, (number | undefined)[]>();
  for (let i = 0; i < scenes.length; i++) {
    const scene = scenes[i];
    const board = scene.visual?.kind === "board" ? scene.visual.board : undefined;
    const items = board ? listItems(board) : [];
    if (!board || items.length < 2) {
      out.push(scene);
      continue;
    }
    // Where the voice reaches each point: this scene (point 1 may be said
    // here) and the scenes after it, in order.
    const found: (number | undefined)[] = items.map(() => undefined);
    let offset = 0;
    let lastJoined = i;
    let k = 0;
    for (let j = i; j < scenes.length && k < items.length; j++) {
      const s = scenes[j];
      if (j > i) {
        if (s.mediaAssetId || s.visual?.kind === "board") break;
        if (offset + s.seconds > maxSeconds) break;
      }
      const said = s.narration ?? s.caption ?? "";
      // The board's own scene can only open point 1; a later sentence can
      // start the next point (or the one after, if a point is not said).
      for (const step of j === i ? [0] : [0, 1]) {
        const idx = k + step;
        if (idx >= items.length) break;
        if (startsPoint(said, idx + 1, items[idx])) {
          found[idx] = offset;
          k = idx + 1;
          if (j > i) lastJoined = j;
          break;
        }
      }
      offset += s.seconds;
    }
    const later = found.filter((c, idx) => c !== undefined && c > 0 && idx > 0).length;
    if (lastJoined === i || later < 2) {
      out.push(scene);
      continue;
    }
    const joined = scenes.slice(i, lastJoined + 1);
    out.push({
      ...scene,
      seconds: Math.round(joined.reduce((sum, s) => sum + s.seconds, 0) * 100) / 100,
      narration: joined.map((s) => s.narration ?? "").filter(Boolean).join(" ") || scene.narration,
      caption: joined.map((s) => s.caption ?? "").filter(Boolean).join(" ") || scene.caption,
    });
    cues.set(out.length - 1, found);
    i = lastJoined;
  }
  return { scenes: out, cues };
}
