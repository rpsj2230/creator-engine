// When the video maker (GitHub Actions) is started, so the free monthly
// minutes last the month. Each run spends about a minute setting itself up,
// so videos are made in batches instead of one run each:
//   - at once for anything a post needs within URGENT_HOURS (and whenever the
//     owner presses a button that asks for a video now);
//   - otherwise once BATCH_SIZE things are waiting, or the oldest has waited
//     MAX_WAIT_HOURS;
//   - and, while the month's minutes run ahead of an even pace, work that is
//     not due soon waits for the next day's share.
// Pure and tested; render-pacing.ts gathers the facts.

export const URGENT_HOURS = 36;
export const BATCH_SIZE = 5;
export const MAX_WAIT_HOURS = 4;

export type PacingItem = { due: string | null; since: string };
export type PacingMinutes = { usedMonth: number; budget: number; usedToday: number; daysLeft: number };
export type PacingDecision = { start: boolean; reason: string; urgent: boolean };

const hours = (ms: number) => ms / 3_600_000;

// The days left in the month (UTC), today included.
export function daysLeftInMonth(now: Date): number {
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.max(1, Math.round((end - today) / 86_400_000));
}

// A public repository's GitHub Actions minutes are free and unlimited:
// then anything waiting is made at once, with no batching.
export function shouldStart(items: readonly PacingItem[], minutes: PacingMinutes | null, now: Date, opts: { freeMinutes?: boolean } = {}): PacingDecision {
  if (items.length === 0) return { start: false, reason: "nothing is waiting", urgent: false };
  if (opts.freeMinutes) return { start: true, reason: `${items.length} waiting; the repository is public, so GitHub minutes are free`, urgent: false };
  const t = now.getTime();
  const urgent = items.filter((i) => i.due && hours(Date.parse(i.due) - t) <= URGENT_HOURS);
  if (urgent.length > 0) return { start: true, reason: `${urgent.length} post${urgent.length === 1 ? " is" : "s are"} due within ${URGENT_HOURS} hours`, urgent: true };
  if (minutes) {
    const left = minutes.budget - minutes.usedMonth;
    if (left <= 0) return { start: false, reason: `this month's ${minutes.budget} minutes for the video maker are used; only posts due within ${URGENT_HOURS} hours are made until the month renews`, urgent: false };
    const share = left / Math.max(1, minutes.daysLeft);
    if (minutes.usedToday >= share) return { start: false, reason: `today's share of the month's minutes is used (${Math.round(minutes.usedToday)} of about ${Math.round(share)}); the rest is made tomorrow, or sooner when its post is due`, urgent: false };
  }
  if (items.length >= BATCH_SIZE) return { start: true, reason: `${items.length} things are waiting`, urgent: false };
  const oldest = Math.max(...items.map((i) => t - Date.parse(i.since)).filter((v) => Number.isFinite(v)));
  if (hours(oldest) >= MAX_WAIT_HOURS) return { start: true, reason: `the oldest has waited ${Math.floor(hours(oldest))} hours`, urgent: false };
  const wait = Math.max(0, MAX_WAIT_HOURS - hours(oldest));
  return { start: false, reason: `${items.length} waiting; made together when ${BATCH_SIZE} are waiting, in about ${Math.ceil(wait)} hour${Math.ceil(wait) === 1 ? "" : "s"} at the latest, or at once for a post due within ${URGENT_HOURS} hours`, urgent: false };
}
