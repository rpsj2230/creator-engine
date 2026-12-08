// The CPU guard: keeps the app well inside Vercel's monthly computing
// allowance, so it is never paused.
//
// Vercel's free plan gives about four hours of Fluid Active CPU a month for
// all of an account's projects together. At 100% Vercel pauses the whole
// project, pages included, until the month resets. So the app counts the CPU
// it uses (cpu-meter.ts, into the database: migration 0038) and steps down
// long before that:
//
//   60%  an alert (Needs me and the owner's devices); nothing changes yet
//   70%  slow mode: background upkeep three times less often, background
//        writing and the TeraBox archive paused, pages stop re-reading
//        themselves
//   80%  background work stops: the database timer stops calling the app
//        (except for a post GitHub has not sent 20 minutes after its time),
//        and machine routes are refused. Pages, sign-in, buttons and the
//        videos the owner asks for keep working
//   95%  pages only: videos wait too
//
// Everything resumes by itself when the month resets. Publishing does not
// depend on it: the GitHub publisher (publish-direct.yml) runs outside Vercel.
//
// The count is the app's own, close to Vercel's but not identical, and blind
// to the account's other projects. The owner can enter the figure Vercel's
// Usage page shows (workflow "vercel-usage"); the guard then uses whichever
// of the two is higher. Pure: tested directly.

import { formatInZone, isValidTimeZone, zonedToUtc, zoneLabel } from "./content/posting-schedule";
import { ALERT_KEYS } from "./alerts";

// The free plan's allowance, until the owner enters another.
export const CPU_ALLOWANCE_MS = 4 * 3_600_000;

export const CPU_STAGE = { normal: 0, notice: 1, slow: 2, stop: 3, pagesOnly: 4 } as const;
export type CpuStage = (typeof CPU_STAGE)[keyof typeof CPU_STAGE];

// The share of the allowance at which each stage starts (the database uses
// the same numbers: private.cpu_stage_of in migration 0038).
export const CPU_THRESHOLDS: readonly (readonly [CpuStage, number])[] = [
  [CPU_STAGE.pagesOnly, 0.95],
  [CPU_STAGE.stop, 0.8],
  [CPU_STAGE.slow, 0.7],
  [CPU_STAGE.notice, 0.6],
];

export function stageFor(usedMs: number, allowanceMs: number): CpuStage {
  if (!(allowanceMs > 0) || !(usedMs > 0)) return CPU_STAGE.normal;
  for (const [stage, share] of CPU_THRESHOLDS) if (usedMs >= allowanceMs * share) return stage;
  return CPU_STAGE.normal;
}

// The month's use: what the app measured, or, once the owner has entered
// Vercel's own figure, that figure plus what was measured since, whichever is
// higher.
export function estimateUsedMs(u: { measuredMs: number; readingMs?: number | null; readingMeasuredMs?: number | null }): number {
  const measured = Math.max(0, u.measuredMs || 0);
  if (u.readingMs === null || u.readingMs === undefined || !Number.isFinite(u.readingMs)) return measured;
  return Math.max(measured, u.readingMs + Math.max(0, measured - (u.readingMeasuredMs ?? 0)));
}

export type CpuGuardState = {
  stage: CpuStage;
  usedMs: number;
  allowanceMs: number;
  measuredMs: number;
  readingMs: number | null;
  readingAt: string | null;
  cycleStart: string | null;
  cycleEnd: string | null;
  alertedStage: number;
};

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

// The database's answer (public.cpu_guard_state) as a typed state; null when
// it is not one (for example before migration 0038 is run).
export function parseGuardState(raw: unknown): CpuGuardState | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const stage = num(r.stage);
  const allowanceMs = num(r.allowance_ms);
  if (stage === null || allowanceMs === null) return null;
  return {
    stage: Math.max(0, Math.min(4, Math.round(stage))) as CpuStage,
    usedMs: num(r.used_ms) ?? 0,
    allowanceMs,
    measuredMs: num(r.measured_ms) ?? 0,
    readingMs: num(r.reading_ms),
    readingAt: str(r.reading_at),
    cycleStart: str(r.cycle_start),
    cycleEnd: str(r.cycle_end),
    alertedStage: num(r.alerted_stage) ?? 0,
  };
}

export const usedPercent = (s: Pick<CpuGuardState, "usedMs" | "allowanceMs">): number => (s.allowanceMs > 0 ? Math.floor((s.usedMs / s.allowanceMs) * 100) : 0);

// When an app instance sends what it has used: once a quarter of a second has
// built up, or once a minute with anything at all, so little is lost when
// Vercel stops an instance, and the count costs almost nothing itself.
export const REPORT_AFTER_MS = 250;
export const REPORT_EVERY_MS = 60_000;
export function shouldReport(unreportedMs: number, sinceLastReportMs: number): boolean {
  if (!(unreportedMs >= 5)) return false;
  return unreportedMs >= REPORT_AFTER_MS || sinceLastReportMs >= REPORT_EVERY_MS;
}

// The routes machines call (the database timer, the GitHub workers). From
// 80% only the publisher (for a post GitHub has not sent) and the owner's
// System check answer; the video worker's routes answer until 95%, so the
// videos the owner asks for are still made.
export const isMachinePath = (path: string): boolean => /^\/api\/(cron|render|batch)(\/|$)/.test(path);
export function machineRouteAllowed(path: string, stage: CpuStage): boolean {
  if (stage < CPU_STAGE.stop || !isMachinePath(path)) return true;
  if (path === "/api/cron/publish" || path === "/api/cron/system-check") return true;
  if (path === "/api/render" || path.startsWith("/api/render/")) return stage < CPU_STAGE.pagesOnly;
  return false;
}

// Slow mode: each piece of upkeep runs three times less often.
export const SLOW_UPKEEP_FACTOR = 3;
export const upkeepFactor = (stage: CpuStage): number => (stage >= CPU_STAGE.slow ? SLOW_UPKEEP_FACTOR : 1);
// Background writing, the AI check-in and the TeraBox archive wait in slow mode.
export const backgroundWritingAllowed = (stage: CpuStage): boolean => stage < CPU_STAGE.slow;

// "4h 9m", "4 h 9 min", "1h", "45m", "2.5h", "1h 2m 30s", or a plain number
// of minutes: the figure Vercel's Usage page shows, in milliseconds. Null
// when it is not one, or more than 1,000 hours.
export function parseUsageText(text: string): number | null {
  const t = text.trim().toLowerCase().replace(/\s+/g, "");
  if (!t) return null;
  let ms: number;
  if (/^\d+(\.\d+)?$/.test(t)) ms = Number(t) * 60_000;
  else {
    const m = /^(?:(\d+(?:\.\d+)?)h(?:rs?|ours?)?)?(?:(\d+(?:\.\d+)?)m(?:ins?|inutes?)?)?(?:(\d+(?:\.\d+)?)s(?:ecs?|econds?)?)?$/.exec(t);
    if (!m || (m[1] === undefined && m[2] === undefined && m[3] === undefined)) return null;
    ms = Number(m[1] ?? 0) * 3_600_000 + Number(m[2] ?? 0) * 60_000 + Number(m[3] ?? 0) * 1000;
  }
  if (!Number.isFinite(ms) || ms < 0 || ms > 1000 * 3_600_000) return null;
  return Math.round(ms);
}

// When the month's allowance resets: "YYYY-MM-DD HH:MM" in `zone`, or a date
// alone, meaning the end of that day (later rather than earlier, so the guard
// never starts a fresh month before Vercel does). Null when it is not a date.
export function parseCycleEnd(text: string, zone = "Asia/Kolkata"): Date | null {
  const m = /^\s*(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?\s*$/.exec(text);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const probe = new Date(Date.UTC(y, mo - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return null;
  const h = m[4] === undefined ? 23 : Number(m[4]);
  const min = m[5] === undefined ? 59 : Number(m[5]);
  if (h > 23 || min > 59) return null;
  return zonedToUtc(`${m[1]}-${m[2]}-${m[3]}`, `${String(h).padStart(2, "0")}:${m[5] ?? "59"}`, isValidTimeZone(zone) ? zone : "UTC");
}

// "4 h 9 min", "45 min" for showing an amount of computing time.
export function formatCpu(ms: number): string {
  const minutes = Math.round(Math.max(0, ms) / 60_000);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

// "Thu 31 Dec, 1:00 pm IST": when the month resets, in the brand's zone.
export function formatReset(iso: string | null, zone: string): string {
  const at = iso ? new Date(iso) : null;
  if (!at || Number.isNaN(at.getTime())) return "the month resets";
  const z = isValidTimeZone(zone) ? zone : "UTC";
  return `${formatInZone(at, z)} ${zoneLabel(z, at)}`;
}

const STAGE_NAMES: Record<CpuStage, string> = {
  0: "normal",
  1: "watching (alert sent)",
  2: "slow mode",
  3: "background work stopped",
  4: "pages only",
};
export const stageName = (stage: CpuStage): string => STAGE_NAMES[stage];

// The line at the top of the app from 60%; null below.
export function guardBanner(s: CpuGuardState, zone: string): { tone: "note" | "warning"; text: string } | null {
  if (s.stage < CPU_STAGE.notice) return null;
  const used = `Vercel computing time: ${usedPercent(s)}% of this month's allowance used.`;
  const until = formatReset(s.cycleEnd, zone);
  if (s.stage === CPU_STAGE.notice) return { tone: "note", text: `${used} Background work slows down at 70% and stops at 80%, so the app stays up. The month resets ${until}.` };
  if (s.stage === CPU_STAGE.slow) return { tone: "note", text: `${used} Slow mode until ${until}: background jobs run less often, background writing waits, and pages do not refresh by themselves (press Check again).` };
  if (s.stage === CPU_STAGE.stop) return { tone: "warning", text: `${used} Background work is stopped until ${until}, so the app stays up. Pages and buttons work, the videos you ask for are made, and posts go out from GitHub.` };
  return { tone: "warning", text: `${used} Pages only until ${until}: videos and background work wait, so the app stays up. Posts go out from GitHub.` };
}

// The alert sent once when a stage is reached (Needs me and the owner's devices).
export const CPU_ALERT_KEY = ALERT_KEYS.cpu;
export function guardAlert(s: CpuGuardState, zone: string): { title: string; body: string; severity: "warning" | "critical" } {
  const until = formatReset(s.cycleEnd, zone);
  const head = `${CPU_ALERT_KEY} ${usedPercent(s)}% used this month`;
  const tail = `It is ${formatCpu(s.usedMs)} of ${formatCpu(s.allowanceMs)}; the month resets ${until}, and everything resumes by itself.`;
  if (s.stage <= CPU_STAGE.notice) {
    return { title: head, body: `Nothing changes yet. At 70% background work slows down; at 80% it stops, so the app itself stays up. ${tail}`, severity: "warning" };
  }
  if (s.stage === CPU_STAGE.slow) {
    return { title: `${head}: slow mode`, body: `Background jobs now run three times less often; background writing and the TeraBox archive wait; pages no longer refresh by themselves. At 80% background work stops. ${tail}`, severity: "warning" };
  }
  if (s.stage === CPU_STAGE.stop) {
    return { title: `${head}: background work stopped`, body: `The rest is kept for the app's pages. Pages, buttons and the videos you ask for still work; posts go out from GitHub. ${tail}`, severity: "critical" };
  }
  return { title: `${head}: pages only`, body: `Videos and all background work wait; the app's pages stay up. Posts go out from GitHub. ${tail}`, severity: "critical" };
}
