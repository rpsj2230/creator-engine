// Counts the CPU time this app uses on Vercel, for the CPU guard
// (cpu-guard-core.ts). Each app instance (a Node.js process) sends what it has
// used since its last report to the database's monthly total. The count is the
// whole process's CPU, so requests that run side by side are never counted
// twice, and its start-up is counted too. Used by the proxy and by the app's
// routes, so it does not import "server-only"; it reads server-only settings.
//
// It never stops a request: any failure is ignored (and the time kept for the
// next report), and before migration 0038 it simply does nothing.

import { parseGuardState, shouldReport, type CpuGuardState } from "./cpu-guard-core";

const STATE_MAX_AGE_MS = 5 * 60_000;
const RETRY_AFTER_FAILURE_MS = 10 * 60_000;

// One record per process, shared by every copy of this module (the proxy and
// the app's routes are bundled separately but can run in the same process;
// each copy counting the process's time would count it twice).
type Meter = {
  reportedMicros: number | null;
  lastReportAt: number;
  pausedUntil: number;
  cached: { state: CpuGuardState | null; at: number } | null;
  reading: Promise<CpuGuardState | null> | null;
};
const meter: Meter = ((globalThis as { __cpuMeter?: Meter }).__cpuMeter ??= { reportedMicros: null, lastReportAt: 0, pausedUntil: 0, cached: null, reading: null });

function settings(): { url: string; key: string } | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  return url && key ? { url: url.replace(/\/$/, ""), key } : null;
}

async function rpc(name: string, body: Record<string, unknown>): Promise<CpuGuardState | null> {
  const s = settings();
  if (!s) return null;
  const res = await fetch(`${s.url}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: s.key, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(3000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`${name}: ${res.status}`);
  const state = parseGuardState(await res.json());
  meter.cached = { state, at: Date.now() };
  return state;
}

function processMicros(): number | null {
  if (typeof process === "undefined" || typeof process.cpuUsage !== "function") return null;
  const u = process.cpuUsage();
  return u.user + u.system;
}

// Sends this instance's CPU time since its last report, when enough has built
// up (shouldReport). Returns the guard's state when it was sent, else null.
export async function flushCpu(): Promise<CpuGuardState | null> {
  const now = processMicros();
  if (now === null || !settings() || Date.now() < meter.pausedUntil) return null;
  // A new process: everything since it started (its start-up included).
  const before = meter.reportedMicros ?? 0;
  const unreportedMs = (now - before) / 1000;
  if (!shouldReport(unreportedMs, Date.now() - meter.lastReportAt)) return null;
  const ms = Math.round(unreportedMs);
  // Claimed before the request, so two reports at once never send the same time.
  meter.reportedMicros = before + ms * 1000;
  meter.lastReportAt = Date.now();
  try {
    return await rpc("add_cpu_usage", { p_ms: ms });
  } catch {
    // Kept for the next report; a missing table or a network fault rests a while.
    meter.reportedMicros = (meter.reportedMicros ?? 0) - ms * 1000;
    meter.pausedUntil = Date.now() + RETRY_AFTER_FAILURE_MS;
    return null;
  }
}

// The guard's state, read at most every five minutes per instance (a report
// refreshes it for free). Null when unknown: the app then behaves normally.
export async function readGuardState(): Promise<CpuGuardState | null> {
  if (meter.cached && Date.now() - meter.cached.at < STATE_MAX_AGE_MS) return meter.cached.state;
  if (!settings() || Date.now() < meter.pausedUntil) return meter.cached?.state ?? null;
  meter.reading ??= rpc("cpu_guard_state", {})
    .catch(() => {
      meter.pausedUntil = Date.now() + RETRY_AFTER_FAILURE_MS;
      return meter.cached?.state ?? null;
    })
    .finally(() => {
      meter.reading = null;
    });
  return meter.reading;
}
