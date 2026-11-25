import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseTokens } from "./core";
import { refreshIfNeeded } from "./oauth";
import { META_VERSION } from "./oauth";
import type { Collaborator } from "./collaborators";

// Checks the collaborator accounts with the platforms themselves, through the
// owner's own connected accounts, before any post depends on them:
// - Instagram: Business Discovery finds a public business or creator account
//   by its username (a personal or private account is not found, and cannot
//   be invited reliably);
// - Facebook: the Page ID must be a Page the owner's Page can see;
// - YouTube: the @handle must be a channel.
// Nothing is posted and nobody is notified.

export type CheckLine = { name: string; channel: "Instagram" | "Facebook" | "YouTube"; ok: boolean; detail: string };

const GRAPH = `https://graph.facebook.com/${META_VERSION}`;

type Conn = { platform: string; external_id: string | null; accessToken: string; login?: string };

async function connection(admin: SupabaseClient, brandId: string, platform: string): Promise<Conn | null> {
  const { data: conn } = await admin.from("social_connections").select("id, platform, external_id, enabled").eq("brand_id", brandId).eq("platform", platform).maybeSingle();
  if (!conn || !conn.enabled) return null;
  const { data: secret } = await admin.rpc("get_social_secret", { p_conn: conn.id });
  let tokens = parseTokens((secret as string) ?? null);
  if (!tokens) return null;
  try {
    tokens = await refreshIfNeeded(platform as "youtube", tokens);
  } catch {
    return null;
  }
  return { platform, external_id: (conn.external_id as string | null) ?? null, accessToken: tokens.accessToken, login: tokens.login };
}

async function checkInstagram(conn: Conn | null, username: string): Promise<{ ok: boolean; detail: string }> {
  if (!conn?.external_id) return { ok: false, detail: "Instagram is not connected, so the account cannot be checked." };
  if (conn.login === "instagram") return { ok: false, detail: "Instagram is connected with its own login; checking other accounts needs the Facebook login (Channels → Instagram)." };
  const url = `${GRAPH}/${conn.external_id}?fields=${encodeURIComponent(`business_discovery.username(${username}){username,name,followers_count}`)}&access_token=${encodeURIComponent(conn.accessToken)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  const data = (await res.json().catch(() => ({}))) as { business_discovery?: { username?: string; name?: string; followers_count?: number }; error?: { message?: string } };
  if (res.ok && data.business_discovery?.username) {
    const b = data.business_discovery;
    return { ok: true, detail: `@${b.username}${b.name ? ` (${b.name})` : ""}${typeof b.followers_count === "number" ? `, ${b.followers_count.toLocaleString("en-SG")} followers` : ""}: found, a public business or creator account.` };
  }
  return {
    ok: false,
    detail: `@${username} could not be confirmed (${(data.error?.message ?? `HTTP ${res.status}`).slice(0, 120)}). Instagram only lets apps look up business and creator accounts, so a public personal account may still work but cannot be checked; a private account cannot take a collab. Check the spelling. If Instagram refuses the collab when posting, the post goes out with “With @${username}” in the caption instead.`,
  };
}

async function checkFacebook(conn: Conn | null, pageId: string): Promise<{ ok: boolean; detail: string }> {
  if (!conn) return { ok: false, detail: "Facebook is not connected, so the Page cannot be checked." };
  const res = await fetch(`${GRAPH}/${encodeURIComponent(pageId)}?fields=name,link&access_token=${encodeURIComponent(conn.accessToken)}`, { signal: AbortSignal.timeout(20_000) });
  const data = (await res.json().catch(() => ({}))) as { name?: string; link?: string; error?: { message?: string } };
  if (res.ok && data.name) return { ok: true, detail: `Page “${data.name}” found. It is invited when a video is published; they accept on their Page.` };
  return { ok: false, detail: `Page ${pageId} was not found (${(data.error?.message ?? `HTTP ${res.status}`).slice(0, 140)}). Copy the Page ID from the Page: About → Page transparency.` };
}

async function checkYouTube(conn: Conn | null, handle: string): Promise<{ ok: boolean; detail: string }> {
  if (!conn) return { ok: false, detail: "YouTube is not connected, so the channel cannot be checked." };
  const res = await fetch(`https://www.googleapis.com/youtube/v3/channels?part=snippet&forHandle=${encodeURIComponent(handle.replace(/^@/, ""))}`, { headers: { Authorization: `Bearer ${conn.accessToken}` }, signal: AbortSignal.timeout(20_000) });
  const data = (await res.json().catch(() => ({}))) as { items?: { snippet?: { title?: string } }[]; error?: { message?: string } };
  const title = data.items?.[0]?.snippet?.title;
  if (res.ok && title) return { ok: true, detail: `Channel “${title}” found. It is named in the description; add the Collab in YouTube Studio to show it on their channel too.` };
  return { ok: false, detail: `${handle} was not found as a YouTube channel${data.error?.message ? ` (${data.error.message.slice(0, 120)})` : ""}.` };
}

export async function checkCollaborators(admin: SupabaseClient, brandId: string, list: Collaborator[]): Promise<CheckLine[]> {
  const needs = { instagram: list.some((c) => c.instagram), facebook: list.some((c) => c.facebookPageId), youtube: list.some((c) => c.youtube) };
  const [ig, fb, yt] = await Promise.all([
    needs.instagram ? connection(admin, brandId, "instagram") : Promise.resolve(null),
    needs.facebook ? connection(admin, brandId, "facebook") : Promise.resolve(null),
    needs.youtube ? connection(admin, brandId, "youtube") : Promise.resolve(null),
  ]);
  const lines: CheckLine[] = [];
  for (const c of list) {
    if (c.instagram) lines.push({ name: c.name, channel: "Instagram", ...(await checkInstagram(ig, c.instagram).catch((e: unknown) => ({ ok: false, detail: e instanceof Error ? e.message : "Check failed." }))) });
    if (c.facebookPageId) lines.push({ name: c.name, channel: "Facebook", ...(await checkFacebook(fb, c.facebookPageId).catch((e: unknown) => ({ ok: false, detail: e instanceof Error ? e.message : "Check failed." }))) });
    if (c.youtube) lines.push({ name: c.name, channel: "YouTube", ...(await checkYouTube(yt, c.youtube).catch((e: unknown) => ({ ok: false, detail: e instanceof Error ? e.message : "Check failed." }))) });
  }
  return lines;
}
