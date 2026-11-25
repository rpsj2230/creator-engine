// The slot keeper: no posting time is left empty. Three layers, as chosen:
// 1. the next 14 days are kept planned (posts written early from ideas, or
//    taken from the evergreen bank when there are no ideas);
// 2. a reserve shelf of posts that are written, built (voice, video,
//    slides) and approved, with no date, ready to drop into any gap;
// 3. a day or so before a posting time that still has no approved post, a
//    shelf post takes it and is scheduled. Only posts the owner approved are
//    ever published. Needs me shows the coming days so nothing is a surprise.
// Pure: the rules are tested directly.

import { slotFor, type PostingSchedule } from "./posting-schedule";

export const KEEPER_ACTION = "brand.slot_keeper";
export const KEEPER_REPORT_ACTION = "content.slot_report";

export type KeeperSettings = {
  enabled: boolean;
  // Posts each posting day should have: every posting time in the schedule, or a fixed number.
  perDay: "schedule" | 1 | 2 | 3;
  // How far ahead the plan is kept full.
  planDays: number;
  // Approved posts kept ready on the reserve shelf.
  shelfSize: number;
  // How long before a posting time a gap is filled from the shelf.
  fillHours: number;
};

export const DEFAULT_KEEPER: KeeperSettings = { enabled: true, perDay: "schedule", planDays: 14, shelfSize: 7, fillHours: 24 };

export function parseKeeper(raw: unknown): KeeperSettings {
  const d = (raw ?? {}) as Partial<Record<keyof KeeperSettings, unknown>>;
  const perDay = d.perDay === 1 || d.perDay === 2 || d.perDay === 3 ? d.perDay : "schedule";
  const num = (v: unknown, min: number, max: number, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback);
  return {
    enabled: d.enabled !== false,
    perDay,
    planDays: num(d.planDays, 3, 30, DEFAULT_KEEPER.planDays),
    shelfSize: num(d.shelfSize, 0, 20, DEFAULT_KEEPER.shelfSize),
    fillHours: num(d.fillHours, 6, 72, DEFAULT_KEEPER.fillHours),
  };
}

const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();
export const addDays = (date: string, n: number) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// The posting times a day should be filled at (none on a day off). On the
// day itself, only times still ahead count.
export function slotsOn(schedule: PostingSchedule, date: string, perDay: KeeperSettings["perDay"], now?: Date): Date[] {
  const day = weekday(date);
  if (!schedule.days.includes(day)) return [];
  const times = day === 0 || day === 6 ? schedule.weekendTimes : schedule.weekdayTimes;
  const count = perDay === "schedule" ? times.length : Math.min(perDay, Math.max(1, times.length));
  const all = Array.from({ length: count }, (_, i) => slotFor(schedule, date, i).at);
  return now ? all.filter((at) => at.getTime() > now.getTime()) : all;
}

export type DayState = { date: string; slots: number; planned: number; approved: number; scheduled: number };

// What each coming day still needs: posts to plan (nothing planned for a
// slot) and posts not yet approved or scheduled.
export function dayNeeds(day: DayState): { toPlan: number; notApproved: number; notScheduled: number } {
  return {
    toPlan: Math.max(0, day.slots - day.planned),
    notApproved: Math.max(0, day.slots - day.approved - day.scheduled),
    notScheduled: Math.max(0, Math.min(day.approved, day.slots - day.scheduled)),
  };
}

// The posting times that should be filled from the shelf now: in the coming
// `hours`, on days without enough approved or scheduled posts.
export function gapsToFill(days: (DayState & { times: Date[] })[], now: Date, hours: number): { date: string; count: number }[] {
  const until = now.getTime() + hours * 3_600_000;
  const out: { date: string; count: number }[] = [];
  for (const day of days) {
    const soon = day.times.filter((t) => t.getTime() > now.getTime() && t.getTime() <= until).length;
    if (soon === 0) continue;
    // Only scheduled posts cover a time: an approved post the owner has not
    // scheduled yet does not go out by itself (it takes the next free time
    // whenever the owner schedules it).
    const covered = day.scheduled;
    const missing = Math.max(0, Math.min(soon, day.times.length - covered));
    if (missing > 0) out.push({ date: day.date, count: missing });
  }
  return out;
}
