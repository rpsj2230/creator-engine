import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { putFirst } from "./route-view";

// Puts one model at the top of every agent's own order, keeping the models
// already listed after it. An agent with no list of its own gets a list of
// just this model; the gateway still adds the automatic models after it, so
// the work goes on when that model cannot answer. Works with the owner's own
// client (the table lets the owner write) or the server's.
// With `onlyAgents`, just those agents are changed (for example the writer
// on one model and the brand check on a cheaper one).
export async function putModelFirstForAll(db: SupabaseClient, brandId: string, modelId: string, onlyAgents?: string[]): Promise<{ agents: string[]; failed: string[] }> {
  const { data: agentRows, error } = await db.from("ai_agents").select("key").or(`brand_id.is.null,brand_id.eq.${brandId}`);
  if (error) throw new Error(error.message);
  const keys = [...new Set((agentRows ?? []).map((row) => row.key as string))].filter((key) => !onlyAgents || onlyAgents.includes(key));
  const { data: routeRows, error: routeError } = await db.from("agent_routes").select("agent_key, model_id, position").eq("brand_id", brandId).order("position", { ascending: true });
  if (routeError) throw new Error(routeError.message);
  const current = new Map<string, string[]>();
  for (const row of routeRows ?? []) current.set(row.agent_key as string, [...(current.get(row.agent_key as string) ?? []), row.model_id as string]);

  const agents: string[] = [];
  const failed: string[] = [];
  for (const key of keys) {
    const before = current.get(key) ?? [];
    const after = putFirst(before, modelId);
    if (after.length === before.length && after.every((id, i) => id === before[i])) {
      agents.push(key);
      continue;
    }
    // Replace this agent's list: clear it, then write the new order. If the
    // write fails, the old order is put back.
    const cleared = await db.from("agent_routes").delete().eq("brand_id", brandId).eq("agent_key", key);
    if (cleared.error) {
      failed.push(key);
      continue;
    }
    const rows = (list: string[]) => list.map((model_id, position) => ({ brand_id: brandId, agent_key: key, model_id, position }));
    const written = await db.from("agent_routes").insert(rows(after));
    if (written.error) {
      if (before.length > 0) await db.from("agent_routes").insert(rows(before));
      failed.push(key);
      continue;
    }
    agents.push(key);
  }
  return { agents, failed };
}
