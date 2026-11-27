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
// full: with `inside` (a campaign's own dates), the rest stay inside them, on
// the least crowded posting days (extra posting times; the owner is asked
// whether to keep them there or move them after the campaign); otherwise
// they go on the first days with room after the end. Never before `notBefore`.
export function placeDates(start: string, end: string, count: number, capacity: Capacity, taken: Map<string, number> = new Map(), notBefore?: string, opts: { inside?: boolean } = {}): string[] {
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
    // The dates are full. Inside: the least crowded posting day of the dates
    // (nearest the wanted day on a tie). Otherwise: the first days with room
    // after them (a year at most).
    if (!pick && opts.inside) {
      let best = Infinity;
      for (let d = 0; d < days; d += 1) {
        const date = addDay(from, d);
        if (capacity(date) <= 0) continue;
        const over = (taken.get(date) ?? 0) + (used.get(date) ?? 0) - capacity(date);
        const score = over * 1000 + Math.abs(d - wanted);
        if (score < best) {
          best = score;
          pick = date;
        }
      }
    }
    for (let d = days; d < days + 366 && !pick && !opts.inside; d += 1) if (room(addDay(from, d))) pick = addDay(from, d);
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
      // A campaign with an end date keeps its posts inside its dates: with no
      // room there, the post stays and the owner chooses (extra posting
      // times, or after the campaign with its end date moved).
      const bounded = Boolean(post.window?.end);
      const hi = post.window?.end && post.window.end >= lo ? post.window.end : bounded ? lo : addDay(lo, 30);
      let to: string | null = null;
      for (let d = date < lo ? lo : addDay(date, 1); d <= hi && !to; d = addDay(d, 1)) if (room(d)) to = d;
      for (let d = addDay(date, -1); d >= lo && !to; d = addDay(d, -1)) if (room(d)) to = d;
      for (let d = addDay(hi, 1), n = 0; n < 366 && !to && !bounded; d = addDay(d, 1), n += 1) if (room(d)) to = d;
      if (!to || to === date) continue;
      count.set(date, (count.get(date) ?? 0) - 1);
      count.set(to, (count.get(to) ?? 0) + 1);
      moves.push({ id: post.id, title: post.title, from: date, to });
    }
  }
  return moves;
}

// A campaign's posts that do not fit its dates, for the owner to decide:
// - `outside`: dated before or after the campaign (not scheduled or published);
// - `extra`: inside the dates but on days already over their posting times
//   (as many as the day is over, the latest made first), unless the owner
//   already chose to keep them there (`kept`).
// `fixed`: published (never moves). `scheduled`: sent to the channels for a
// time, not out yet: it can still be brought inside the dates (and is then
// scheduled again), but it never counts as an extra post on its day.
export type DatePost = { id: string; date: string; fixed: boolean; createdAt: string; scheduled?: boolean };
export function campaignFit(
  posts: DatePost[],
  window: { start: string | null; end: string | null },
  dayTotals: Map<string, number>,
  capacity: Capacity,
  today: string,
  kept: Set<string> = new Set(),
): { outside: DatePost[]; extra: DatePost[] } {
  const movable = posts.filter((p) => !p.fixed && p.date >= today);
  const outside = movable.filter((p) => (window.start && p.date < window.start) || (window.end && p.date > window.end));
  const extra: DatePost[] = [];
  const byDay = new Map<string, DatePost[]>();
  for (const p of movable) if (!outside.includes(p) && !kept.has(p.id) && !p.scheduled) byDay.set(p.date, [...(byDay.get(p.date) ?? []), p]);
  // Posts the owner kept on a day are accepted there: they use up its extra times.
  const keptOn = new Map<string, number>();
  for (const p of movable) if (kept.has(p.id)) keptOn.set(p.date, (keptOn.get(p.date) ?? 0) + 1);
  for (const [date, list] of byDay) {
    const over = (dayTotals.get(date) ?? 0) - capacity(date) - (keptOn.get(date) ?? 0);
    if (over <= 0) continue;
    extra.push(...[...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, over));
  }
  return { outside: outside.sort((a, b) => a.date.localeCompare(b.date)), extra: extra.sort((a, b) => a.date.localeCompare(b.date)) };
}

// The first free posting times after `after` (not on it), one post at a time:
// where posts go when the owner moves them after their campaign.
export function firstFreeDays(after: string, count: number, capacity: Capacity, taken: Map<string, number> = new Map()): string[] {
  const used = new Map<string, number>();
  const out: string[] = [];
  for (let d = addDay(after, 1), n = 0; out.length < count && n < 366; d = addDay(d, 1), n += 1) {
    while (out.length < count && capacity(d) - (taken.get(d) ?? 0) - (used.get(d) ?? 0) > 0) {
      used.set(d, (used.get(d) ?? 0) + 1);
      out.push(d);
    }
  }
  return out;
}
