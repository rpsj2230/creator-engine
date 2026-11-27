import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isSocialPlatform, PLATFORM_LABEL, parseTokens, type SocialPlatform } from "./core";
import { connectionNotice, formatWhen, isEndedMessage, isReconnectError, newHealth, parseHealth, reconnectMessage, RECONNECT_MESSAGE, shouldRemove, shouldWarn, type ConnectionHealth } from "./health-core";
import { linkedinSignInState } from "./linkedin";
import { instagramHost, metaAccessState } from "./meta";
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

// A sign-in was just made: note when, and when the service says it will end.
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

// The service refused the sign-in: record it and tell the owner once.
export async function markEnded(admin: SupabaseClient, conn: { id: string; brand_id: string }, now = new Date(), platform: SocialPlatform = "youtube"): Promise<void> {
  const existing = (await row(admin, conn.id))?.health ?? newHealth(now, null);
  if (existing.state === "ended") return;
  await write(admin, conn.id, conn.brand_id, { ...existing, state: "ended", endedAt: now.toISOString() });
  await admin.from("notifications").insert({ brand_id: conn.brand_id, type: "publish", severity: "warning", title: `${PLATFORM_LABEL[platform]} needs to be connected again`, body: reconnectMessage(platform), link: "/publish" });
}

type Conn = { id: string; brand_id: string; platform: string; enabled: boolean };

// Who ends a sign-in, in words, for the notices below.
const ENDER: Record<SocialPlatform, string> = { youtube: "Google", facebook: "Facebook", instagram: "Facebook", linkedin: "LinkedIn" };

// Asks the service whether the stored sign-in still works: the only way to
// learn that it was ended or withdrawn before a post is due. YouTube is asked
// for a fresh access token (and the new one is kept); LinkedIn and Meta are
// asked who the token belongs to.
async function stillWorks(admin: SupabaseClient, conn: Conn, platform: SocialPlatform): Promise<"ok" | "ended" | "unknown"> {
  const { data: secret } = await admin.rpc("get_social_secret", { p_conn: conn.id });
  const tokens = parseTokens((secret as string) ?? null);
  if (!tokens) return "unknown";
  if (platform === "linkedin") return linkedinSignInState(tokens.accessToken);
  // Instagram's own login: its token is renewed here when due, then checked.
  if (platform === "instagram" && tokens.login === "instagram") {
    try {
      const fresh = await refreshIfNeeded("instagram", tokens);
      if (fresh.accessToken !== tokens.accessToken) await admin.rpc("set_social_secret", { p_conn: conn.id, p_secret: JSON.stringify(fresh) });
      return metaAccessState(fresh.accessToken, fetch, instagramHost("instagram"));
    } catch (error) {
      return isEndedMessage(error instanceof Error ? error.message : "") ? "ended" : "unknown";
    }
  }
  if (platform === "facebook" || platform === "instagram") return metaAccessState(tokens.accessToken);
  if (!tokens.refreshToken) return "unknown";
  try {
    const fresh = await refreshIfNeeded("youtube", tokens, true);
    if (fresh.accessToken !== tokens.accessToken) await admin.rpc("set_social_secret", { p_conn: conn.id, p_secret: JSON.stringify(fresh) });
    return "ok";
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    // Anything else (Google unreachable for a moment) is tried again next time.
    return message === RECONNECT_MESSAGE || isReconnectError(message) ? "ended" : "unknown";
  }
}

// Looks at every connected channel a few times a day: warns the owner the
// day before Google or LinkedIn ends a sign-in, notices one that has been
// ended or withdrawn (on Facebook too), and removes what is stored about one
// that stayed ended.
export async function checkConnections(admin: SupabaseClient, now = new Date()): Promise<{ ran: boolean; checked: number; warned: number; ended: number; removed: number }> {
  const result = { ran: false, checked: 0, warned: 0, ended: 0, removed: 0 };
  const { data: last } = await admin.from("audit_logs").select("id, details").eq("action", CHECK_ACTION).order("id", { ascending: true }).limit(1);
  const lastRow = last?.[0] as { id: number; details: { at?: string } | null } | undefined;
  if (lastRow?.details?.at && now.getTime() - Date.parse(lastRow.details.at) < CHECK_EVERY_MS) return result;
  if (lastRow) await admin.from("audit_logs").update({ details: { at: now.toISOString() } }).eq("id", lastRow.id);
  else await admin.from("audit_logs").insert({ actor_type: "system", action: CHECK_ACTION, entity_type: "app", details: { at: now.toISOString() } });
  result.ran = true;

  const { data: conns } = await admin.from("social_connections").select("id, brand_id, platform, enabled");
  for (const conn of (conns ?? []) as Conn[]) {
    if (!isSocialPlatform(conn.platform)) continue;
    const platform = conn.platform;
    const label = PLATFORM_LABEL[platform];
    result.checked += 1;
    const found = await row(admin, conn.id);
    let health = found?.health ?? null;
    const { data: brand } = await admin.from("brands").select("timezone").eq("id", conn.brand_id).maybeSingle();
    const timeZone = (brand as { timezone?: string | null } | null)?.timezone ?? null;

    // What Google has ended and the owner has not renewed is not kept.
    if (health && shouldRemove(health, now)) {
      await admin.from("social_connections").delete().eq("id", conn.id);
      await forgetConnection(admin, conn.id);
      await admin.from("notifications").insert({ brand_id: conn.brand_id, type: "publish", title: `The ${label} connection was removed`, body: `${ENDER[platform]} ended the ${label} sign-in some weeks ago and it was not renewed, so what the app stored about it has been deleted. Connect ${label} again in Channels whenever you wish.`, link: "/publish" });
      result.removed += 1;
      continue;
    }

    if (health && shouldWarn(health, now)) {
      await admin.from("notifications").insert({
        brand_id: conn.brand_id,
        type: "publish",
        severity: "warning",
        title: `Connect ${label} again before the sign-in ends`,
        body: `${connectionNotice(health, now, timeZone, platform).text} Open Channels and press “Connect again”. It takes a few seconds. Posts due after ${health.refreshExpiresAt ? formatWhen(health.refreshExpiresAt, timeZone) : "then"} will not be published there until you do.`,
        link: "/publish",
      });
      health = { ...health, warned: true };
      await write(admin, conn.id, conn.brand_id, health);
      result.warned += 1;
    }

    if (health?.state === "ended") continue;
    // A connection made before these checks existed has no record yet: start one.
    if (!health) await write(admin, conn.id, conn.brand_id, newHealth(now, null));
    if ((await stillWorks(admin, conn, platform)) === "ended") {
      await markEnded(admin, conn, now, platform);
      result.ended += 1;
    }
  }
  return result;
}
