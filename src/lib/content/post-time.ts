// When a post goes out: the moment it was published, the time it is
// scheduled for on its channels, or (not scheduled yet) the posting time it
// is planned for on its day. Pure: tested directly.

import { slotFor, weekdayOf, type PostingSchedule } from "./posting-schedule";

export type JobTime = { platform: string; status: string; scheduled_at?: string | null; published_at?: string | null; updated_at?: string | null };
export type PostTime = { at: string | null; kind: "published" | "scheduled" | "planned" | "none" };

// From its channel jobs: published (first time out), or scheduled (earliest time).
export function postTime(jobs: JobTime[]): PostTime {
  const out = jobs
    .filter((j) => j.status === "published")
    .map((j) => j.published_at ?? j.updated_at ?? "")
    .filter(Boolean)
    .sort()[0];
  if (out) return { at: out, kind: "published" };
  const next = jobs
    .filter((j) => j.status === "queued" || j.status === "publishing")
    .map((j) => j.scheduled_at ?? "")
    .filter(Boolean)
    .sort()[0];
  if (next) return { at: next, kind: "scheduled" };
  return { at: null, kind: "none" };
}

const minute = (iso: string) => iso.slice(0, 16);

// Times for the posts of one day: their own (published or scheduled), and for
// the rest the day's posting times not taken yet, in order (earliest made
// first). A post beyond the day's posting times has no planned time.
export function dayTimes(date: string, posts: { id: string; createdAt?: string }[], jobsOf: Map<string, JobTime[]>, schedule: PostingSchedule): Map<string, PostTime> {
  const out = new Map<string, PostTime>();
  const taken = new Set<string>();
  const waiting: { id: string; createdAt?: string }[] = [];
  for (const p of posts) {
    const t = postTime(jobsOf.get(p.id) ?? []);
    if (t.at) {
      out.set(p.id, t);
      taken.add(minute(new Date(t.at).toISOString()));
    } else waiting.push(p);
  }
  const day = weekdayOf(date);
  const count = schedule.days.includes(day) ? (day === 0 || day === 6 ? schedule.weekendTimes : schedule.weekdayTimes).length : 0;
  const free: Date[] = [];
  for (let i = 0; i < count; i += 1) {
    const at = slotFor(schedule, date, i).at;
    if (!taken.has(minute(at.toISOString()))) free.push(at);
  }
  free.sort((a, b) => a.getTime() - b.getTime());
  waiting.sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""));
  waiting.forEach((p, i) => out.set(p.id, free[i] ? { at: free[i].toISOString(), kind: "planned" } : { at: null, kind: "none" }));
  return out;
}

// "7:30 pm" in the audience's time zone.
export const clock = (iso: string, zone: string): string =>
  new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(iso));

// How a time reads next to a post: "7:30 pm", "Published 7:31 pm", "About 7:30 pm".
export function timeText(t: PostTime | undefined, zone: string): string {
  if (!t?.at) return t?.kind === "none" ? "Extra time (after the usual times)" : "";
  const c = clock(t.at, zone);
  return t.kind === "published" ? `Published ${c}` : t.kind === "scheduled" ? c : `About ${c}`;
}

// Posts of a day in the order they go out (no time last).
export function byTime<T extends { id: string }>(posts: T[], times: Map<string, PostTime>): T[] {
  const key = (p: T) => times.get(p.id)?.at ?? "9999";
  return [...posts].sort((a, b) => key(a).localeCompare(key(b)));
}
