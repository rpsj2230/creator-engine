// The daily download budget of the file storage. Backblaze B2 lets each
// account download about 1 GB a day for free; past that, with a $0 cap, every
// download is refused until midnight UTC, and a scheduled post cannot go out.
// So the app keeps its own count of what it reads from each storage, by
// purpose, and decides what may read:
//   - publish:    a post going out. Always allowed.
//   - render:     making a video (voiceover, music, your own clips). Allowed
//                 up to almost the whole budget.
//   - preview:    watching a video in the app. Allowed while what is left
//                 covers today's scheduled posts.
//   - background: catch-up jobs, archiving, AI descriptions. Same rule.
// It also chooses where new finished videos are stored when there are two
// Backblaze accounts: on the one with the least storage and download load,
// so both fill up and are read evenly. Pure and tested.

export const READ_ACTION = "storage.read";
export type ReadPurpose = "publish" | "render" | "preview" | "background";

// Backblaze's free downloads per account per day (decimal GB, as it counts).
export const B2_DAILY_FREE_BYTES = 1_000_000_000;
// A margin for reads the app cannot see (a seek in a preview, a retry).
const SAFETY = 0.95;

export const budgetForProvider = (provider: string | null | undefined): number | null => (provider === "backblaze_b2" ? B2_DAILY_FREE_BYTES : null);

// The start of the storage's day (Backblaze counts from midnight UTC).
export const storageDayStart = (now = new Date()): string => `${now.toISOString().slice(0, 10)}T00:00:00.000Z`;
export const storageDayEnd = (now = new Date()): string => new Date(Date.parse(storageDayStart(now)) + 86_400_000).toISOString();

export type BudgetState = { budget: number | null; used: number; reserve: number };
export type Decision = { ok: boolean; reason?: string };

const mb = (bytes: number) => `${Math.round(bytes / 1_000_000)} MB`;

// Whether a read of `bytes` for `purpose` may go ahead.
export function mayRead(state: BudgetState, bytes: number, purpose: ReadPurpose): Decision {
  if (state.budget === null || purpose === "publish") return { ok: true };
  const limit = state.budget * SAFETY;
  const size = Math.max(0, bytes);
  if (purpose === "render") {
    return state.used + size <= limit ? { ok: true } : { ok: false, reason: `today's free downloads are almost used (${mb(state.used)} of ${mb(state.budget)})` };
  }
  if (state.used + size + state.reserve <= limit) return { ok: true };
  return {
    ok: false,
    reason: `kept for today's scheduled posts: ${mb(state.used)} of ${mb(state.budget)} used, ${mb(state.reserve)} still needed by posts going out before midnight UTC`,
  };
}

// What today's remaining scheduled posts will read: each channel reads the
// video once; Instagram reads a Short twice (the Reel and the Story).
export type DueJob = { platform: string; bytes: number; shortVideo: boolean };
export const reserveFor = (jobs: readonly DueJob[]): number =>
  jobs.reduce((sum, j) => sum + j.bytes * (j.platform === "instagram" && j.shortVideo ? 2 : 1), 0);

// Sums today's recorded reads per storage target.
export function readsByTarget(rows: readonly { details: { target?: unknown; bytes?: unknown } | null }[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) {
    const target = typeof r.details?.target === "string" ? r.details.target : "";
    const bytes = Number(r.details?.bytes);
    if (!target || !(bytes > 0)) continue;
    out.set(target, (out.get(target) ?? 0) + bytes);
  }
  return out;
}

// Finished videos (read again when they are published and watched) as
// opposed to working files (voiceovers, pictures), by the generated file's name.
export const isFinishedVideoName = (name: string): boolean => /^(video|teaser|story|preview)-/.test(name);

// The load of one storage for choosing where a new file goes: its share of
// space used, plus, for a finished video, its share of daily downloads that
// is already spoken for (read today, and a third of the videos waiting there
// to be published, as those go out over the coming days).
export type LoadInput = { id: string; capacityBytes: number; usedBytes: number; dailyBudget: number | null; readToday: number; pendingBytes: number };
export function storageLoad(t: LoadInput, finishedVideo: boolean): number {
  const space = t.capacityBytes > 0 ? t.usedBytes / t.capacityBytes : 1;
  if (!finishedVideo || !t.dailyBudget) return space;
  return space + (t.readToday + t.pendingBytes / 3) / t.dailyBudget;
}

// The storage for a new file: of those with room, the least loaded (ties by
// id, so the choice is stable). Null when none has room.
export function pickByLoad(targets: readonly LoadInput[], size: number, finishedVideo: boolean): LoadInput | null {
  const room = targets.filter((t) => t.capacityBytes - t.usedBytes >= size);
  if (room.length === 0) return null;
  return [...room].sort((a, b) => storageLoad(a, finishedVideo) - storageLoad(b, finishedVideo) || a.id.localeCompare(b.id))[0];
}
