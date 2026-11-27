import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseAttempt, type ConnectAttempt } from "./attempts-core";
import type { OAuthKind } from "./oauth";

// One record per brand and service of the latest attempt to connect, so the
// Channels page can say what happened even when the service never sent the
// owner back (it keeps them on its own page when something is wrong).
const ACTION = "social.connect_attempt";

async function latestRow(admin: SupabaseClient, brandId: string, kind: OAuthKind): Promise<{ id: number; attempt: ConnectAttempt | null } | null> {
  const { data } = await admin.from("audit_logs").select("id, details").eq("brand_id", brandId).eq("action", ACTION).eq("details->>kind", kind).order("id", { ascending: false }).limit(1);
  const row = data?.[0] as { id: number; details: unknown } | undefined;
  return row ? { id: row.id, attempt: parseAttempt(row.details) } : null;
}

export async function recordAttempt(admin: SupabaseClient, brandId: string, userId: string | null, kind: OAuthKind, outcome: Omit<ConnectAttempt, "kind" | "at"> & { at?: string }): Promise<void> {
  const details: ConnectAttempt = { kind, at: outcome.at ?? new Date().toISOString(), state: outcome.state, message: outcome.message.slice(0, 400) };
  const existing = await latestRow(admin, brandId, kind);
  if (existing) await admin.from("audit_logs").update({ details }).eq("id", existing.id);
  else await admin.from("audit_logs").insert({ brand_id: brandId, actor_id: userId, actor_type: userId ? "user" : "system", action: ACTION, entity_type: "social_connection", entity_id: brandId, details });
}

export async function readAttempts(db: SupabaseClient, brandId: string): Promise<Map<OAuthKind, ConnectAttempt>> {
  const { data } = await db.from("audit_logs").select("details").eq("brand_id", brandId).eq("action", ACTION).order("id", { ascending: false }).limit(10);
  const map = new Map<OAuthKind, ConnectAttempt>();
  for (const row of (data ?? []) as { details: unknown }[]) {
    const attempt = parseAttempt(row.details);
    if (attempt && !map.has(attempt.kind)) map.set(attempt.kind, attempt);
  }
  return map;
}
