import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MINUTES_ACTION, minutesBudget, minutesLevel, monthMinutes, monthStart, projectedMinutes, type MinutesLevel } from "./github-minutes-core";

export type MinutesUsage = { used: number; budget: number; projected: number; level: MinutesLevel; byWorkflow: { workflow: string; minutes: number; runs: number }[]; reported: boolean };

// This month's GitHub minutes, from what the workflow runs reported.
export async function githubMinutes(admin: SupabaseClient, now = new Date()): Promise<MinutesUsage> {
  const { data } = await admin.from("audit_logs").select("details").eq("action", MINUTES_ACTION).gte("created_at", monthStart(now)).limit(5000);
  const rows = ((data ?? []) as { details: { seconds?: unknown; workflow?: unknown } | null }[]).map((r) => ({ seconds: Number(r.details?.seconds ?? 0), workflow: String(r.details?.workflow ?? "other") }));
  const { total, byWorkflow } = monthMinutes(rows);
  const budget = minutesBudget(process.env);
  const projected = projectedMinutes(total, now);
  return { used: total, budget, projected, level: minutesLevel(total, projected, budget), byWorkflow, reported: rows.length > 0 };
}
