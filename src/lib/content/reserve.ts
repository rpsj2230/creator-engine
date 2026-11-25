// The reserve shelf: approved posts with a finished video (or slides) and no
// date. They are not scheduled; when a posting time is about to go empty,
// the slot keeper puts one there by itself. The owner can also send any
// post there ("Keep in reserve") or schedule one from it. Pure.

export const RESERVE_ACTION = "content.kept_in_reserve";

// The order the keeper takes shelf posts in: the ones the owner has just put
// in reserve themselves (in the last 3 days) last, so a post the owner took
// off the calendar is not put straight back on it; otherwise oldest first.
export function shelfOrder<T extends { id: string }>(rows: T[], recentlyReserved: Set<string>): T[] {
  return [...rows.filter((r) => !recentlyReserved.has(r.id)), ...rows.filter((r) => recentlyReserved.has(r.id))];
}

// What "Keep in reserve" says, by the post's stage.
export function reserveMessage(title: string, status: string, hadJobs: number): string {
  const unscheduled = hadJobs > 0 ? " Its scheduled publishing is cancelled." : "";
  if (status === "approved") return `${title} is in reserve: no date, not scheduled.${unscheduled} It fills an empty posting time by itself, or schedule it any time from Needs me → Reserve shelf.`;
  return `${title} will go to the reserve shelf: it has no date now. Once you approve it and its video is made, it waits there for an empty posting time.`;
}
