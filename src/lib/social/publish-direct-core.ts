// Publishing from GitHub after a pause (scripts/publish-direct.ts): posts
// whose time passed long ago (while the app could not publish) are not all
// sent at once. Each moves to the next free posting time, the oldest first,
// as the app does when a post's date has passed. A post only a little late
// (the runner's own timer can lag) goes out at once. Pure: tested directly.

export const SPREAD_AFTER_MS = 2 * 3_600_000;

export type QueuedJob = { content_id: string; brand_id: string; scheduled_at: string };

// The posts to move to new times, each once, in the order they were due.
export function overduePosts(jobs: readonly QueuedJob[], now: Date, graceMs = SPREAD_AFTER_MS): QueuedJob[] {
  const seen = new Set<string>();
  return [...jobs]
    .filter((j) => Number.isFinite(Date.parse(j.scheduled_at)) && now.getTime() - Date.parse(j.scheduled_at) > graceMs)
    .sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at))
    .filter((j) => (seen.has(j.content_id) ? false : (seen.add(j.content_id), true)));
}
