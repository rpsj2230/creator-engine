// One calendar for every campaign. Each campaign used to spread its posts
// over its own dates without seeing the others, so two or three campaigns
// running at once could put 7 or 8 posts on one day. Now:
// - a day holds at most its posting times (Settings → Posting schedule, or
//   the fixed number under Never an empty posting time), and nothing on a
//   day off;
// - new posts are dated around the posts already on the calendar, from any
//   campaign;
// - crowded days are evened out by themselves: posts not yet scheduled move
//   to the nearest day with room, inside their campaign's dates first.
// Posts that are scheduled, published, or dated by the owner never move.
// Pure: the rules are tested directly.

import { slotsOn, type KeeperSettings } from "@/lib/content/keeper-core";
import type { PostingSchedule } from "@/lib/content/posting-schedule";

export const OWNER_DATE_ACTION = "content.date_set_by_owner";

const DAY = 86_400_000;
export const addDay = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);

export type Capacity = (date: string) => number;

// How many posts a day can take: its posting times (all of them, or the
// owner's fixed number a day), none on a day off.
export function capacityFor(schedule: PostingSchedule, perDay: KeeperSettings["perDay"]): Capacity {
  const memo = new Map<string, number>();
  return (date: string) => {
    let n = memo.get(date);
    if (n === undefined) {
      n = slotsOn(schedule, date, perDay).length;
      memo.set(date, n);
    }
    return n;
  };
}

// Dates for `count` new posts between `start` and `end` (inclusive), spread
// evenly, each on the nearest day that still has room once the posts
// already there (`taken`, any campaign) are counted. When the dates are
// full, the rest go on the first days with room after the end. Never before
// `notBefore`.
export function placeDates(start: string, end: string, count: number, capacity: Capacity, taken: Map<string, number> = new Map(), notBefore?: string): string[] {
  if (count <= 0) return [];
  const from = notBefore && notBefore > start ? notBefore : start;
  const to = end < from ? from : end;
  const days = daysBetween(from, to) + 1;
  const used = new Map<string, number>();
  const room = (date: string) => capacity(date) - (taken.get(date) ?? 0) - (used.get(date) ?? 0) > 0;
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const wanted = count === 1 ? 0 : Math.round((i * (days - 1)) / (count - 1));
    let pick: string | null = null;
    // The nearest day with room inside the dates: later first, then earlier.
    for (let d = wanted; d < days && !pick; d += 1) if (room(addDay(from, d))) pick = addDay(from, d);
    for (let d = wanted - 1; d >= 0 && !pick; d -= 1) if (room(addDay(from, d))) pick = addDay(from, d);
    // The dates are full: the first days with room after them (a year at most).
    for (let d = days; d < days + 366 && !pick; d += 1) if (room(addDay(from, d))) pick = addDay(from, d);
    // No room anywhere (no posting days at all): the wanted day.
    pick ??= addDay(from, wanted);
    used.set(pick, (used.get(pick) ?? 0) + 1);
    out.push(pick);
  }
  return out.sort();
}

export type CalendarPost = {
  id: string;
  date: string;
  title?: string;
  // Scheduled, published, or dated by the owner: stays where it is.
  fixed: boolean;
  // Approved posts stay on their day before posts still being written.
  approved: boolean;
  createdAt: string;
  // The campaign's dates, kept to when there is room.
  window?: { start: string | null; end: string | null };
};

export type Move = { id: string; title?: string; from: string; to: string };

// Evens out crowded days from `today` on: on a day with more posts than it
// can take, the posts that can move (latest made first, ones still being
// written before approved ones) go to the nearest day with room, after
// `today`, inside their campaign's dates first (later days first, then
// earlier), else the first day with room after those dates.
export function rebalance(posts: CalendarPost[], capacity: Capacity, today: string): Move[] {
  const count = new Map<string, number>();
  for (const p of posts) count.set(p.date, (count.get(p.date) ?? 0) + 1);
  const room = (date: string) => capacity(date) - (count.get(date) ?? 0) > 0;
  const firstDay = addDay(today, 1);
  const moves: Move[] = [];
  const crowded = [...count.keys()].filter((date) => date >= today && (count.get(date) ?? 0) > capacity(date)).sort();
  for (const date of crowded) {
    const movable = posts
      .filter((p) => p.date === date && !p.fixed)
      // Moved first: still being written, then the latest made.
      .sort((a, b) => Number(a.approved) - Number(b.approved) || b.createdAt.localeCompare(a.createdAt));
    for (const post of movable) {
      if ((count.get(date) ?? 0) <= capacity(date)) break;
      const lo = post.window?.start && post.window.start > firstDay ? post.window.start : firstDay;
      const hi = post.window?.end && post.window.end >= lo ? post.window.end : addDay(lo, 30);
      let to: string | null = null;
      for (let d = date < lo ? lo : addDay(date, 1); d <= hi && !to; d = addDay(d, 1)) if (room(d)) to = d;
      for (let d = addDay(date, -1); d >= lo && !to; d = addDay(d, -1)) if (room(d)) to = d;
      for (let d = addDay(hi, 1), n = 0; n < 366 && !to; d = addDay(d, 1), n += 1) if (room(d)) to = d;
      if (!to || to === date) continue;
      count.set(date, (count.get(date) ?? 0) - 1);
      count.set(to, (count.get(to) ?? 0) + 1);
      moves.push({ id: post.id, title: post.title, from: date, to });
    }
  }
  return moves;
}
