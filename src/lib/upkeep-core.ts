// How often the background upkeep runs. Vercel's free plan allows about four
// hours of computing a month for all of the owner's apps together (about
// eight minutes a day), so the worker and the publisher do each piece of
// upkeep only as often as it is useful, not on every call. Writing posts and
// publishing them are not upkeep: they run whenever they are due.
// Pure: tested directly.

export const UPKEEP_ACTION = "worker.upkeep";

export const UPKEEP_EVERY_MINUTES = {
  // Worker
  media: 30, // videos and slides for posts waiting for them (also started on approval)
  alerts: 30, // posts due soon and not approved, then push to the owner's devices
  archive: 30, // TeraBox: moves only at night anyway; the daily check
  keeper: 60, // the 14-day plan, the reserve shelf, close gaps
  companions: 60, // course build-along pages
  questions: 120, // suggested answers, fact tags and fingerprints, duplicates
  course: 360, // course episodes written ahead of their dates
  long: 360, // the weekly long video
  cleanup: 360, // the storage clean-up
  inbox: 180, // the presenter's drop folder in Supabase Storage, moved to the usual storage (presenter-inbox-core.ts)
  hindi: 720, // Hindi versions of the best posts
  // Publisher
  results: 180, // how published videos are doing
  connections: 360, // sign-ins about to end
  dated: 360, // published posts dated by when they went out
} as const;

export type UpkeepTask = keyof typeof UPKEEP_EVERY_MINUTES;
export type UpkeepLog = Partial<Record<UpkeepTask, string>>;

// The tasks due now: never run, or last run at least their interval ago (a
// minute's slack, so a timer that fires a little early still counts). In the
// CPU guard's slow mode every interval is `factor` times longer.
export function dueUpkeep(last: UpkeepLog, now: Date, tasks: readonly UpkeepTask[] = Object.keys(UPKEEP_EVERY_MINUTES) as UpkeepTask[], factor = 1): Set<UpkeepTask> {
  const due = new Set<UpkeepTask>();
  const stretch = Math.max(1, factor);
  for (const task of tasks) {
    const at = Date.parse(last[task] ?? "");
    if (!Number.isFinite(at) || now.getTime() - at >= (UPKEEP_EVERY_MINUTES[task] * stretch - 1) * 60_000) due.add(task);
  }
  return due;
}

export function parseUpkeepLog(details: unknown): UpkeepLog {
  const out: UpkeepLog = {};
  const d = (details ?? {}) as Record<string, unknown>;
  for (const task of Object.keys(UPKEEP_EVERY_MINUTES) as UpkeepTask[]) if (typeof d[task] === "string") out[task] = d[task] as string;
  return out;
}

// A run of the worker that continues the writing straight away (more posts
// were due) does no upkeep, and the chain stops after a few runs: the timer
// carries on from there.
export const MAX_CHAIN = 3;
export function shouldContinue(outcomes: readonly string[], stillDue: number, chain: number): boolean {
  if (stillDue <= 0 || chain >= MAX_CHAIN) return false;
  // Only real progress continues at once. A model that is resting or failing
  // is tried again by the timer, not in a loop.
  return outcomes.some((o) => o === "done") && !outcomes.some((o) => o.startsWith("waiting"));
}
