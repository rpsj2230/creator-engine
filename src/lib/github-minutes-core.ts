// GitHub minutes: the time GitHub Actions spends on this app's workers. Free
// without limit on a public repository; on a private one, the account has a
// monthly allowance and the rest is paid (or work stops). Each workflow run
// reports its own time (scripts/report-minutes.sh); GitHub bills every job
// rounded up to the whole minute. Pure, so it can be tested.

export const MINUTES_ACTION = "github.minutes";
export const DEFAULT_MINUTES_BUDGET = 1000;
// Past this share of the budget (used, or on course by the month's end), the owner is told.
export const WARN_SHARE = 0.8;

export type MinutesRow = { seconds: number; workflow: string };

export function minutesBudget(env: Record<string, string | undefined>): number {
  const n = Number.parseInt(String(env.GITHUB_MINUTES_BUDGET ?? ""), 10);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_MINUTES_BUDGET;
}

export const billed = (seconds: number) => Math.max(1, Math.ceil(Math.max(0, seconds) / 60));

export function monthMinutes(rows: MinutesRow[]): { total: number; byWorkflow: { workflow: string; minutes: number; runs: number }[] } {
  const by = new Map<string, { minutes: number; runs: number }>();
  let total = 0;
  for (const r of rows) {
    const m = billed(r.seconds);
    total += m;
    const cur = by.get(r.workflow) ?? { minutes: 0, runs: 0 };
    by.set(r.workflow, { minutes: cur.minutes + m, runs: cur.runs + 1 });
  }
  return { total, byWorkflow: [...by.entries()].map(([workflow, v]) => ({ workflow, ...v })).sort((a, b) => b.minutes - a.minutes) };
}

// Where the month is heading at this pace (from the first day of the month, UTC).
export function projectedMinutes(used: number, now: Date): number {
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
  const elapsed = Math.max(now.getTime() - start, 6 * 3_600_000); // at least six hours, so day one does not jump
  return Math.round((used * (end - start)) / elapsed);
}

export type MinutesLevel = "ok" | "warn" | "over";
export function minutesLevel(used: number, projected: number, budget: number): MinutesLevel {
  if (used >= budget) return "over";
  if (used >= budget * WARN_SHARE || projected >= budget) return "warn";
  return "ok";
}

export const monthStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
