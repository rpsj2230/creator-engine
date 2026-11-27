// When posts go out: the audience's time zone, the days to post on, and the
// times of day that suit them. A post's date comes from the calendar; this
// decides the moment on that date, in the audience's own time.
//
// The defaults are starting points for an audience in India, drawn from the
// usual pattern of when people are on their phones (the evening above all, the
// lunch break, the morning commute; later in the morning at weekends). They are
// not measurements of this brand's audience: the owner should adjust them as
// their own results come in. Pure and tested.

export type PostingSchedule = {
  // IANA time zone of the audience, e.g. "Asia/Kolkata".
  timezone: string;
  // Days to post on, 0 = Sunday … 6 = Saturday.
  days: number[];
  // Times of day, best first. The first post of a day takes the first time, a
  // second post the next, and so on.
  weekdayTimes: string[];
  weekendTimes: string[];
};

export const DEFAULT_WEEKDAY_TIMES = ["20:00", "13:00", "08:30"];
export const DEFAULT_WEEKEND_TIMES = ["11:00", "20:00"];
export const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
export const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// Zones offered first in Settings; any valid IANA zone can also be typed.
export const COMMON_ZONES: { zone: string; label: string }[] = [
  { zone: "Asia/Kolkata", label: "India (IST)" },
  { zone: "Asia/Singapore", label: "Singapore (SGT)" },
  { zone: "Asia/Dubai", label: "UAE (GST)" },
  { zone: "Europe/London", label: "United Kingdom" },
  { zone: "America/New_York", label: "US East" },
  { zone: "America/Los_Angeles", label: "US West" },
  { zone: "Australia/Sydney", label: "Australia East" },
];

export function isValidTimeZone(zone: string): boolean {
  if (!zone || zone.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export function defaultSchedule(timezone: string): PostingSchedule {
  return { timezone: isValidTimeZone(timezone) ? timezone : "Asia/Kolkata", days: [...ALL_DAYS], weekdayTimes: [...DEFAULT_WEEKDAY_TIMES], weekendTimes: [...DEFAULT_WEEKEND_TIMES] };
}

// Reads times typed by a person: "20:00, 1 pm; 8.30am" -> ["20:00", "13:00", "08:30"].
// Anything that is not a time of day is dropped; duplicates are removed.
export function parseTimes(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/[,;\n]+/)) {
    const m = /^\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?\s*$/i.exec(raw);
    if (!m) continue;
    let hour = Number(m[1]);
    const minute = m[2] ? Number(m[2]) : 0;
    const half = m[3]?.toLowerCase();
    if (half) {
      if (hour < 1 || hour > 12) continue;
      hour = (hour % 12) + (half === "pm" ? 12 : 0);
    }
    if (hour > 23 || minute > 59) continue;
    const time = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
    if (!out.includes(time)) out.push(time);
  }
  return out.slice(0, 6);
}

const validTimes = (value: unknown): string[] => (Array.isArray(value) ? parseTimes(value.filter((v) => typeof v === "string").join(",")) : []);

// A stored schedule, made safe: anything missing or malformed falls back to
// the default for the brand's time zone, so a bad value never stops posting.
export function parseSchedule(raw: unknown, fallbackZone: string): PostingSchedule {
  const base = defaultSchedule(fallbackZone);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return base;
  const r = raw as Record<string, unknown>;
  const days = Array.isArray(r.days) ? [...new Set(r.days.filter((d): d is number => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6))].sort((a, b) => a - b) : [];
  const weekdayTimes = validTimes(r.weekdayTimes);
  const weekendTimes = validTimes(r.weekendTimes);
  return {
    timezone: typeof r.timezone === "string" && isValidTimeZone(r.timezone) ? r.timezone : base.timezone,
    days: days.length > 0 ? days : base.days,
    weekdayTimes: weekdayTimes.length > 0 ? weekdayTimes : base.weekdayTimes,
    weekendTimes: weekendTimes.length > 0 ? weekendTimes : base.weekendTimes,
  };
}

// The weekday of a calendar date (0 = Sunday), independent of any time zone.
export function weekdayOf(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

// How far a zone is ahead of UTC at a given instant, in minutes.
function offsetMinutes(at: Date, zone: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(at);
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
  return Math.round((asUtc - at.getTime()) / 60000);
}

// The instant at which it is `time` on `date` in `zone`.
export function zonedToUtc(date: string, time: string, zone: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const [h, min] = time.split(":").map(Number);
  const wall = Date.UTC(y, m - 1, d, h, min);
  // Two passes settle the offset on days when the clocks change.
  let at = new Date(wall - offsetMinutes(new Date(wall), zone) * 60000);
  at = new Date(wall - offsetMinutes(at, zone) * 60000);
  return at;
}

// The calendar date (YYYY-MM-DD) of an instant in `zone`.
export function dateInZone(at: Date, zone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: isValidTimeZone(zone) ? zone : "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

// The instants a calendar month (YYYY-MM) starts and ends at in `zone`.
export function monthInZone(month: string, zone: string): { start: Date; end: Date } {
  const [y, m] = month.split("-").map(Number);
  const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
  const safe = isValidTimeZone(zone) ? zone : "UTC";
  return { start: zonedToUtc(`${month}-01`, "00:00", safe), end: zonedToUtc(next, "00:00", safe) };
}

export const isPostingDay = (schedule: PostingSchedule, date: string): boolean => schedule.days.includes(weekdayOf(date));

// The time for a post on a date. `position` is how many posts that day already
// have a time: 0 takes the best slot, 1 the next, and so on (repeating if a day
// has more posts than slots).
export function slotFor(schedule: PostingSchedule, date: string, position = 0): { time: string; at: Date } {
  const day = weekdayOf(date);
  const times = day === 0 || day === 6 ? schedule.weekendTimes : schedule.weekdayTimes;
  const time = times[Math.max(0, position) % times.length];
  return { time, at: zonedToUtc(date, time, schedule.timezone) };
}

// An extra posting time on a day whose usual times are all taken, for a post
// the owner put on that day themselves: 45 minutes after one of the usual
// times (the best first), else 90, never one already taken, never sooner than
// ten minutes from now and never late at night (07:00 to 22:59 there).
// Null when the day has none left.
export function extraSlotOn(schedule: PostingSchedule, date: string, taken: Set<string>, now: Date): Date | null {
  const day = weekdayOf(date);
  const count = (day === 0 || day === 6 ? schedule.weekendTimes : schedule.weekdayTimes).length;
  const hourThere = (at: Date) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: schedule.timezone, hour: "2-digit", hourCycle: "h23" }).format(at));
  for (const minutes of [45, 90, -45]) {
    for (let i = 0; i < count; i += 1) {
      const at = new Date(slotFor(schedule, date, i).at.getTime() + minutes * 60_000);
      const hour = hourThere(at);
      if (at.getTime() < now.getTime() + 10 * 60_000 || hour < 7 || hour > 22 || taken.has(at.toISOString().slice(0, 16))) continue;
      return at;
    }
  }
  return null;
}

const addDays = (date: string, n: number): string => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

// The first posting day on or after a date.
export function nextPostingDay(schedule: PostingSchedule, date: string): string {
  for (let i = 0; i < 7; i++) {
    const candidate = addDays(date, i);
    if (isPostingDay(schedule, candidate)) return candidate;
  }
  return date;
}

// The first posting time from `from` onwards that no other post has taken:
// on each posting day, the day's times in order of preference, skipping as
// many as that day already has posts (`taken`). A time less than `leadMs`
// away is not offered, so there is room to get the post ready. Looks up to
// `days` ahead; if every time is taken, the best time on the next posting day
// is shared.
export function nextFreeSlot(schedule: PostingSchedule, from: Date, taken: Map<string, number>, opts: { leadMs?: number; days?: number } = {}): { date: string; time: string; at: Date } {
  const lead = opts.leadMs ?? 10 * 60_000;
  const today = dateInZone(from, schedule.timezone);
  const days = opts.days ?? 60;
  for (let i = 0; i < days; i++) {
    const date = addDays(today, i);
    if (!isPostingDay(schedule, date)) continue;
    const day = weekdayOf(date);
    const count = (day === 0 || day === 6 ? schedule.weekendTimes : schedule.weekdayTimes).length;
    for (let position = taken.get(date) ?? 0; position < count; position++) {
      const slot = slotFor(schedule, date, position);
      if (slot.at.getTime() >= from.getTime() + lead) return { date, ...slot };
    }
  }
  const date = nextPostingDay(schedule, addDays(today, 1));
  return { date, ...slotFor(schedule, date, 0) };
}

// "Tue 24 Nov, 8:00 pm" in the audience's zone, for showing a scheduled moment.
export function formatInZone(at: Date, zone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true }).format(at);
}

// A short name for a zone at a moment, e.g. "IST" or "GMT+5:30".
export function zoneLabel(zone: string, at: Date = new Date()): string {
  const known = COMMON_ZONES.find((z) => z.zone === zone)?.label;
  const short = new Intl.DateTimeFormat("en-GB", { timeZone: zone, timeZoneName: "short" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? zone;
  return known ? known : short;
}

// The next few moments a post would go out, from `from` (now, by default).
export function upcomingSlots(schedule: PostingSchedule, count = 3, from: Date = new Date()): Date[] {
  const start = from.toISOString().slice(0, 10);
  const out: Date[] = [];
  for (let i = 0; i < 14 && out.length < count; i++) {
    const date = addDays(start, i);
    if (!isPostingDay(schedule, date)) continue;
    const at = slotFor(schedule, date).at;
    if (at.getTime() > from.getTime()) out.push(at);
  }
  return out;
}
