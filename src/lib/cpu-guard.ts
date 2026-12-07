import "server-only";
import { after } from "next/server";
import { CPU_ALERT_KEY, CPU_STAGE, guardAlert, type CpuGuardState, type CpuStage } from "./cpu-guard-core";
import { flushCpu, readGuardState } from "./cpu-meter";

// The CPU guard on the app's side (cpu-guard-core.ts explains it).

// Counts this request's computing once the answer has been sent: the
// instance's CPU time goes to the month's total, and the owner is alerted once
// when a new stage is reached. Called where every page, button and machine
// route passes (getUser, cronAuthorized). Never throws, never delays a reply.
export function noteCpu(): void {
  try {
    after(async () => {
      try {
        const state = await flushCpu();
        if (state && state.stage > state.alertedStage && state.stage >= CPU_STAGE.notice) await alertOwner(state);
      } catch {
        // The count is a courtesy; it never breaks the work it measures.
      }
    });
  } catch {
    // Outside a request (a script): nothing to count on Vercel.
  }
}

// The current stage; normal when unknown (before migration 0038, or with the
// database out of reach), so the guard never stops work by mistake.
export async function cpuStage(): Promise<CpuStage> {
  return (await readGuardState().catch(() => null))?.stage ?? CPU_STAGE.normal;
}

export async function cpuGuardState(): Promise<CpuGuardState | null> {
  return readGuardState().catch(() => null);
}

// Once per stage per month: claimed in the database first, so two instances
// never send the same alert.
async function alertOwner(state: CpuGuardState): Promise<void> {
  const { adminConfigured, createAdminClient } = await import("./supabase/admin");
  if (!adminConfigured()) return;
  const admin = createAdminClient();
  const { data: claimed } = await admin.rpc("claim_cpu_alert", { p_stage: state.stage });
  if (claimed !== true) return;
  const { raiseAlert } = await import("./alerts-server");
  const { data: brands } = await admin.from("brands").select("id, timezone");
  for (const brand of (brands ?? []) as { id: string; timezone: string | null }[]) {
    const alert = guardAlert(state, brand.timezone || "Asia/Kolkata");
    await raiseAlert(admin, brand.id, { key: CPU_ALERT_KEY, title: alert.title, body: alert.body, link: "/system-check", severity: alert.severity, everyHours: 1 });
  }
  const { pushNewAlerts } = await import("./push-server");
  await pushNewAlerts(admin).catch(() => 0);
}
