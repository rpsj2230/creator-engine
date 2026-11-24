import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { testModel } from "./gateway";
import type { ProbeResult } from "./probe-core";

type ModelRow = { id: string; model_id: string; input_cost_per_mtok: number | null; output_cost_per_mtok: number | null; ai_providers: { name: string; enabled: boolean | null; owner_id: string } };

// Asks every switched-on model of one owner a one-word question, a few at a
// time. Each answer or failure is recorded like any other call, so the router
// learns from it at once. Paid models are left out unless asked for: testing
// them costs a little, and with no budget they are not used anyway.
export async function probeModels(ownerId: string, opts: { includePaid?: boolean; concurrency?: number } = {}): Promise<{ results: ProbeResult[]; skippedPaid: number }> {
  const admin = createAdminClient();
  const { data } = await admin.from("ai_models").select("id, model_id, input_cost_per_mtok, output_cost_per_mtok, ai_providers!inner(name, enabled, owner_id)").eq("ai_providers.owner_id", ownerId).eq("enabled", true);
  const rows = ((data ?? []) as unknown as ModelRow[]).filter((m) => m.ai_providers?.enabled !== false);
  const isPaid = (m: ModelRow) => Number(m.input_cost_per_mtok) > 0 || Number(m.output_cost_per_mtok) > 0;
  const chosen = rows.filter((m) => opts.includePaid || !isPaid(m));
  const results: ProbeResult[] = [];
  const queue = [...chosen];
  const worker = async () => {
    for (let model = queue.shift(); model; model = queue.shift()) {
      const started = Date.now();
      try {
        const answer = await testModel(model.id, ownerId);
        results.push({ model: model.model_id, provider: model.ai_providers.name, ok: true, ms: answer.latencyMs, paid: isPaid(model) });
      } catch (error) {
        results.push({ model: model.model_id, provider: model.ai_providers.name, ok: false, ms: Date.now() - started, error: error instanceof Error ? error.message : "failed", paid: isPaid(model) });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(opts.concurrency ?? 6, chosen.length)) }, worker));
  return { results, skippedPaid: rows.length - chosen.length };
}

// Twice a day the models are asked by themselves, so the router's knowledge
// of which ones answer is never stale when real work arrives. It is given a
// fixed time and never holds the caller up beyond it.
const PROBE_ACTION = "system.model_probe";
const PROBE_EVERY_MS = 12 * 3_600_000;
export async function probeIfDue(admin: SupabaseClient, now = new Date(), maxMs = 50_000): Promise<{ ran: boolean; answered?: number; asked?: number }> {
  const { data: last } = await admin.from("audit_logs").select("id, details").eq("action", PROBE_ACTION).order("id", { ascending: true }).limit(1);
  const lastRow = last?.[0] as { id: number; details: { at?: string } | null } | undefined;
  if (lastRow?.details?.at && now.getTime() - Date.parse(lastRow.details.at) < PROBE_EVERY_MS) return { ran: false };
  if (lastRow) await admin.from("audit_logs").update({ details: { at: now.toISOString() } }).eq("id", lastRow.id);
  else await admin.from("audit_logs").insert({ actor_type: "system", action: PROBE_ACTION, entity_type: "app", details: { at: now.toISOString() } });

  const { data: owners } = await admin.from("ai_providers").select("owner_id").eq("enabled", true).limit(50);
  const ownerIds = [...new Set(((owners ?? []) as { owner_id: string }[]).map((o) => o.owner_id))].slice(0, 3);
  let answered = 0;
  let asked = 0;
  const all = (async () => {
    for (const ownerId of ownerIds) {
      const { results } = await probeModels(ownerId);
      asked += results.length;
      answered += results.filter((r) => r.ok).length;
    }
  })();
  await Promise.race([all, new Promise((resolve) => setTimeout(resolve, maxMs))]);
  return { ran: true, answered, asked };
}
