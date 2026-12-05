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

// One line per channel that could not be published, for the run's log. The
// repository is public, so the log shows only the channel, the start of the
// post's id and the reason, with web addresses and key-like strings removed
// (a platform's error can quote a file address or a token); never a title.
export type FailedJob = { platform: string; content_id: string; error: string | null; updated_at: string };

const LABEL: Record<string, string> = { youtube: "YouTube", facebook: "Facebook", instagram: "Instagram", linkedin: "LinkedIn" };

export function redactReason(reason: string | null, max = 300): string {
  const text = (reason ?? "No reason was recorded.")
    .replace(/https?:\/\/\S+/gi, "[address]")
    .replace(/\b[A-Za-z0-9_\-]{32,}\b/g, "[key]")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function failureLine(job: FailedJob): string {
  return `${LABEL[job.platform] ?? job.platform}, post ${job.content_id.slice(0, 8)} (${job.updated_at.slice(0, 16)} UTC): ${redactReason(job.error)}`;
}
