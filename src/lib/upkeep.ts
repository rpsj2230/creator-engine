import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseUpkeepLog, UPKEEP_ACTION, type UpkeepLog, type UpkeepTask } from "./upkeep-core";

// When each piece of background upkeep last ran (one small record, read once
// and written once per run). See upkeep-core.ts.
export async function readUpkeep(admin: SupabaseClient): Promise<{ id: number | null; log: UpkeepLog }> {
  const { data } = await admin.from("audit_logs").select("id, details").eq("action", UPKEEP_ACTION).order("id", { ascending: true }).limit(1);
  const row = (data ?? [])[0] as { id: number; details: unknown } | undefined;
  return { id: row?.id ?? null, log: parseUpkeepLog(row?.details) };
}

export async function saveUpkeep(admin: SupabaseClient, record: { id: number | null; log: UpkeepLog }, ran: readonly UpkeepTask[], at = new Date()): Promise<void> {
  if (ran.length === 0) return;
  // Read again just before writing, so two runs at once keep each other's times.
  const fresh = await readUpkeep(admin).catch(() => record);
  const log: UpkeepLog = { ...fresh.log };
  for (const task of ran) log[task] = at.toISOString();
  if (fresh.id !== null) await admin.from("audit_logs").update({ details: log }).eq("id", fresh.id);
  else await admin.from("audit_logs").insert({ actor_type: "system", action: UPKEEP_ACTION, entity_type: "app", details: log });
}
