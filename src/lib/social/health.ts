import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseTokens } from "./core";
import { connectionNotice, formatWhen, isReconnectError, newHealth, parseHealth, RECONNECT_MESSAGE, shouldRemove, shouldWarn, type ConnectionHealth } from "./health-core";
import { refreshIfNeeded } from "./oauth";

// One row of the audit log per connection holds its health; it is replaced in
// place. Nothing secret is kept there: only dates and a state.
const ACTION = "social.health";
const CHECK_ACTION = "social.health_check";
// How often the connections are looked at.
const CHECK_EVERY_MS = 6 * 3_600_000;

async function row(admin: SupabaseClient, connId: string): Promise<{ id: number; health: ConnectionHealth | null } | null> {
  const { data } = await admin.from("audit_logs").select("id, details").eq("action", ACTION).eq("entity_id", connId).order("id", { ascending: true }).limit(1);
  const found = data?.[0] as { id: number; details: unknown } | undefined;
  return found ? { id: found.id, health: parseHealth(found.details) } : null;
}

async function write(admin: SupabaseClient, connId: string, brandId: string | null, health: ConnectionHealth): Promise<void> {
  const existing = await row(admin, connId);
  if (existing) await admin.from("audit_logs").update({ details: health }).eq("id", existing.id);
  else await admin.from("audit_logs").insert({ brand_id: brandId, actor_type: "system", action: ACTION, entity_type: "social_connection", entity_id: connId, details: health });
}

// A sign-in was just made: note when, and when Google says it will end.
export async function recordConnected(admin: SupabaseClient, connId: string, brandId: string, refreshExpiresAt: string | null, now = new Date()): Promise<void> {
  await write(admin, connId, brandId, newHealth(now, refreshExpiresAt));
}

export async function forgetConnection(admin: SupabaseClient, connId: string): Promise<void> {
  await admin.from("audit_logs").delete().eq("action", ACTION).eq("entity_id", connId);
}

export async function readHealth(admin: SupabaseClient, connIds: string[]): Promise<Map<string, ConnectionHealth>> {
  const map = new Map<string, ConnectionHealth>();
  if (connIds.length === 0) return map;
  const { data } = await admin.from("audit_logs").select("entity_id, details").eq("action", ACTION).in("entity_id", connIds);
  for (const found of (data ?? []) as { entity_id: string; details: unknown }[]) {
    const health = parseHealth(found.details);
    if (health) map.set(found.entity_id, health);
  }
  return map;
}

// Google refused the sign-in: record it and tell the owner once.
export async function markEnded(admin: SupabaseClient, conn: { id: string; brand_id: string }, now = new Date()): Promise<void> {
  const existing = (await row(admin, conn.id))?.health ?? newHealth(now, null);
  if (existing.state === "ended") return;
  await write(admin, conn.id, conn.brand_id, { ...existing, state: "ended", endedAt: now.toISOString() });
  await admin.from("notifications").insert({ brand_id: conn.brand_id, type: "publish", severity: "warning", title: "YouTube needs to be connected again", body: RECONNECT_MESSAGE, link: "/publish" });
}

type Conn = { id: string; brand_id: string; platform: string; enabled: boolean };

// Looks at every connected YouTube channel a few times a day: warns the owner
// the day before Google ends a sign-in, notices one that has been ended or
// withdrawn, and removes what is stored about one that stayed ended.
export async function checkConnections(admin: SupabaseClient, now = new Date()): Promise<{ ran: boolean; checked: number; warned: number; ended: number; removed: number }> {
  const result = { ran: false, checked: 0, warned: 0, ended: 0, removed: 0 };
  const { data: last } = await admin.from("audit_logs").select("id, details").eq("action", CHECK_ACTION).order("id", { ascending: true }).limit(1);
  const lastRow = last?.[0] as { id: number; details: { at?: string } | null } | undefined;
  if (lastRow?.details?.at && now.getTime() - Date.parse(lastRow.details.at) < CHECK_EVERY_MS) return result;
  if (lastRow) await admin.from("audit_logs").update({ details: { at: now.toISOString() } }).eq("id", lastRow.id);
  else await admin.from("audit_logs").insert({ actor_type: "system", action: CHECK_ACTION, entity_type: "app", details: { at: now.toISOString() } });
  result.ran = true;

  const { data: conns } = await admin.from("social_connections").select("id, brand_id, platform, enabled").eq("platform", "youtube");
  for (const conn of (conns ?? []) as Conn[]) {
    result.checked += 1;
    const found = await row(admin, conn.id);
    let health = found?.health ?? null;
    const { data: brand } = await admin.from("brands").select("timezone").eq("id", conn.brand_id).maybeSingle();
    const timeZone = (brand as { timezone?: string | null } | null)?.timezone ?? null;

    // What Google has ended and the owner has not renewed is not kept.
    if (health && shouldRemove(health, now)) {
      await admin.from("social_connections").delete().eq("id", conn.id);
      await forgetConnection(admin, conn.id);
      await admin.from("notifications").insert({ brand_id: conn.brand_id, type: "publish", title: "The YouTube connection was removed", body: "Google ended the YouTube sign-in some weeks ago and it was not renewed, so what the app stored about it has been deleted. Connect YouTube again in Channels whenever you wish.", link: "/publish" });
      result.removed += 1;
      continue;
    }

    if (health && shouldWarn(health, now)) {
      await admin.from("notifications").insert({
        brand_id: conn.brand_id,
        type: "publish",
        severity: "warning",
        title: "Connect YouTube again before the sign-in ends",
        body: `${connectionNotice(health, now, timeZone).text} Open Channels and press “Connect again”. It takes a few seconds. Posts due after ${health.refreshExpiresAt ? formatWhen(health.refreshExpiresAt, timeZone) : "then"} will not be uploaded until you do.`,
        link: "/publish",
      });
      health = { ...health, warned: true };
      await write(admin, conn.id, conn.brand_id, health);
      result.warned += 1;
    }

    // Ask Google for a fresh access token: the only way to learn that a
    // sign-in was ended or withdrawn before a post is due.
    if (health?.state === "ended") continue;
    try {
      const { data: secret } = await admin.rpc("get_social_secret", { p_conn: conn.id });
      const tokens = parseTokens((secret as string) ?? null);
      if (!tokens?.refreshToken) continue;
      const fresh = await refreshIfNeeded("youtube", tokens, true);
      if (fresh.accessToken !== tokens.accessToken) await admin.rpc("set_social_secret", { p_conn: conn.id, p_secret: JSON.stringify(fresh) });
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (message === RECONNECT_MESSAGE || isReconnectError(message)) {
        await markEnded(admin, conn, now);
        result.ended += 1;
      }
      // Anything else (Google unreachable for a moment) is tried again next time.
    }
  }
  return result;
}
