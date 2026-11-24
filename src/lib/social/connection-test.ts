import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PLATFORM_LABEL, parseTokens, type SocialPlatform } from "./core";
import { scopeFinding, testSummary, type TestFinding } from "./connection-test-core";
import { instagramHost } from "./meta";
import { META_VERSION, refreshIfNeeded } from "./oauth";

const GRAPH = `https://graph.facebook.com/${META_VERSION}`;

async function json(url: string, init?: RequestInit): Promise<{ ok: boolean; status: number; body: Record<string, unknown> }> {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000), cache: "no-store" });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: res.ok, status: res.status, body };
  } catch {
    return { ok: false, status: 0, body: {} };
  }
}
const metaError = (body: Record<string, unknown>) => String((body.error as { message?: unknown } | undefined)?.message ?? "");

// The permissions a Meta token carries, asked with the app's own key.
async function metaScopes(token: string): Promise<string[] | null> {
  const app = process.env.META_APP_ID && process.env.META_APP_SECRET ? `${process.env.META_APP_ID}|${process.env.META_APP_SECRET}` : "";
  if (!app) return null;
  const r = await json(`${GRAPH}/debug_token?input_token=${encodeURIComponent(token)}&access_token=${encodeURIComponent(app)}`);
  const data = r.body.data as { scopes?: unknown; is_valid?: unknown } | undefined;
  return Array.isArray(data?.scopes) ? (data!.scopes as string[]) : null;
}

// Asks the service whether a connected account works and may publish. Never posts.
export async function testConnection(admin: SupabaseClient, conn: { id: string; platform: SocialPlatform; external_id: string | null; account_name: string | null }): Promise<{ ok: boolean; text: string }> {
  const label = `${PLATFORM_LABEL[conn.platform]}${conn.account_name ? ` (${conn.account_name})` : ""}`;
  const { data: secret } = await admin.rpc("get_social_secret", { p_conn: conn.id });
  let tokens = parseTokens((secret as string) ?? null);
  if (!tokens) return { ok: false, text: `${label}: no stored sign-in. Press “Connect again”.` };
  const findings: TestFinding[] = [];

  try {
    tokens = await refreshIfNeeded(conn.platform, tokens);
  } catch (error) {
    return { ok: false, text: `${label}: ${error instanceof Error ? error.message : "the sign-in could not be renewed"}` };
  }

  if (conn.platform === "youtube") {
    const me = await json("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", { headers: { Authorization: `Bearer ${tokens.accessToken}` } });
    const channel = (me.body.items as { snippet?: { title?: string } }[] | undefined)?.[0]?.snippet?.title;
    findings.push(me.ok && channel ? { ok: true, text: `YouTube answered for the channel “${channel}”.` } : { ok: false, text: `YouTube did not answer for this sign-in (HTTP ${me.status}). Press “Connect again”.` });
    const info = await json(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(tokens.accessToken)}`);
    findings.push(scopeFinding("youtube", typeof info.body.scope === "string" ? info.body.scope.split(" ") : null));
  } else if (conn.platform === "linkedin") {
    const me = await json("https://api.linkedin.com/v2/userinfo", { headers: { Authorization: `Bearer ${tokens.accessToken}` } });
    findings.push(me.ok ? { ok: true, text: `LinkedIn answered for ${String(me.body.name ?? "your profile")}.` } : { ok: false, text: `LinkedIn did not answer for this sign-in (HTTP ${me.status}). Press “Connect again”.` });
    findings.push(scopeFinding("linkedin", typeof (me.body as { scope?: unknown }).scope === "string" ? String((me.body as { scope?: unknown }).scope).split(/[ ,]/) : null));
  } else if (conn.platform === "facebook") {
    const page = await json(`${GRAPH}/${conn.external_id}?fields=name&access_token=${encodeURIComponent(tokens.accessToken)}`);
    findings.push(page.ok ? { ok: true, text: `Facebook answered for the Page “${String(page.body.name ?? conn.account_name ?? "")}”.` } : { ok: false, text: `Facebook did not answer for the Page: ${metaError(page.body) || `HTTP ${page.status}`}.` });
    findings.push(scopeFinding("facebook", await metaScopes(tokens.accessToken)));
  } else if (conn.platform === "instagram") {
    const own = tokens.login === "instagram";
    const host = instagramHost(tokens.login);
    const account = await json(`${host}/${conn.external_id}?fields=username&access_token=${encodeURIComponent(tokens.accessToken)}`);
    findings.push(account.ok ? { ok: true, text: `Instagram answered for @${String(account.body.username ?? "")}.` } : { ok: false, text: `Instagram did not answer for the account: ${metaError(account.body) || `HTTP ${account.status}`}.` });
    // The publishing API itself: how many of the day's 100 posts are used.
    const limit = await json(`${host}/${conn.external_id}/content_publishing_limit?fields=quota_usage&access_token=${encodeURIComponent(tokens.accessToken)}`);
    const used = (limit.body.data as { quota_usage?: unknown }[] | undefined)?.[0]?.quota_usage;
    findings.push(limit.ok ? { ok: true, text: `The publishing API answered: ${Number(used ?? 0)} of 100 posts used in the last 24 hours.` } : { ok: false, text: `The publishing API refused: ${metaError(limit.body) || `HTTP ${limit.status}`}.` });
    if (!own) findings.push(scopeFinding("instagram", await metaScopes(tokens.accessToken)));
  }
  return testSummary(label, findings);
}

// Looks through a connected Facebook Page for the Instagram account linked
// to it, with the Page's own sign-in.
export async function findPageInstagram(pageId: string, pageToken: string): Promise<{ found: { id: string; username: string | null } | null; problem: string }> {
  const { pageInstagram } = await import("./connection-test-core");
  const r = await json(`${GRAPH}/${pageId}?fields=instagram_business_account{id,username},connected_instagram_account{id,username}&access_token=${encodeURIComponent(pageToken)}`);
  if (!r.ok) return { found: null, problem: metaError(r.body) || `HTTP ${r.status}` };
  return { found: pageInstagram(r.body), problem: "" };
}
