import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseEngines, type VoiceReport } from "./voice-report-core";

// The worker's last check of its voice engines, kept as one row of the audit
// log and replaced by each new check. The System check page reads it.
const ACTION = "system.voice_engines";

export async function saveVoiceReport(admin: SupabaseClient, engines: VoiceReport["engines"]): Promise<void> {
  const details = { at: new Date().toISOString(), engines };
  const { data } = await admin.from("audit_logs").select("id").eq("action", ACTION).order("id", { ascending: true }).limit(1);
  const row = data?.[0] as { id: number } | undefined;
  if (row) await admin.from("audit_logs").update({ details }).eq("id", row.id);
  else await admin.from("audit_logs").insert({ actor_type: "system", action: ACTION, entity_type: "worker", details });
}

export async function readVoiceReport(admin: SupabaseClient): Promise<VoiceReport | null> {
  const { data } = await admin.from("audit_logs").select("details").eq("action", ACTION).order("id", { ascending: true }).limit(1);
  const details = (data?.[0] as { details?: { at?: unknown; engines?: unknown } } | undefined)?.details;
  if (!details || typeof details.at !== "string") return null;
  const engines = parseEngines(details.engines);
  return Object.keys(engines).length > 0 ? { at: details.at, engines } : null;
}
