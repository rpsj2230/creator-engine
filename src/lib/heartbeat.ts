import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { callerOf, type Via } from "./system-check-core";

// A note of when each background route was last called, and by whom (the
// database timer, GitHub, the app itself, or someone by hand). The system
// check reads it to say whether the timers are really firing. One row per
// route and caller is kept in the audit log and updated in place.
const ACTION = "system.heartbeat";

export type Beat = { route: string; via: Via; at: string; count: number };

// Never throws and never blocks the route's real work for long.
export async function recordHeartbeat(admin: SupabaseClient, route: string, request: { headers: { get(name: string): string | null } }): Promise<void> {
  try {
    const via = callerOf(request.headers.get("user-agent"));
    const at = new Date().toISOString();
    const { data } = await admin.from("audit_logs").select("id, details").eq("action", ACTION).eq("entity_type", route).eq("details->>via", via).order("id", { ascending: true }).limit(1);
    const row = data?.[0] as { id: number; details: { count?: number } | null } | undefined;
    if (row) await admin.from("audit_logs").update({ details: { via, at, count: Number(row.details?.count ?? 0) + 1 } }).eq("id", row.id);
    else await admin.from("audit_logs").insert({ actor_type: "system", action: ACTION, entity_type: route, details: { via, at, count: 1 } });
  } catch {
    // A heartbeat is only a note; the work goes on without it.
  }
}

export async function readHeartbeats(admin: SupabaseClient): Promise<Beat[]> {
  const { data } = await admin.from("audit_logs").select("entity_type, details").eq("action", ACTION).limit(200);
  return ((data ?? []) as { entity_type: string | null; details: { via?: Via; at?: string; count?: number } | null }[])
    .filter((r) => r.entity_type && r.details?.at && r.details.via)
    .map((r) => ({ route: r.entity_type as string, via: r.details!.via as Via, at: r.details!.at as string, count: Number(r.details!.count ?? 1) }));
}

// The most recent call of a route by one caller (or by anyone).
export function lastBeat(beats: Beat[], route: string, via?: Via): Beat | null {
  const found = beats.filter((b) => b.route === route && (!via || b.via === via)).sort((a, b) => b.at.localeCompare(a.at));
  return found[0] ?? null;
}
