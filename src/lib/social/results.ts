import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseTokens, type SocialPlatform, type SocialTokens } from "./core";
import { instagramHost } from "./meta";
import { refreshIfNeeded } from "./oauth";
import {
  INSTAGRAM_POST_METRICS,
  instagramInsightsUrl,
  instagramNeedsPermission,
  learnFromResults,
  parseInstagramInsights,
  parseYouTubeAnalytics,
  parseYouTubeStats,
  RESULTS_ACTION,
  RESULTS_STATUS_ACTION,
  resultsBrief,
  youtubeAnalyticsUrl,
  youtubeChannelProbeUrl,
  youtubeRefusal,
  youtubeStatsUrl,
  type Learning,
  type PostResult,
  type ResultPlatform,
  type ResultPost,
} from "./results-core";
import { seriesOf } from "@/lib/content/series";

// Reads how each published video is doing on YouTube and Instagram (see
// results-core.ts), at most twice a day per post, for 45 days after it was
// published, and keeps the latest figures. Called by the publishing timer.

const DAY = 86_400_000;
const REFRESH_MS = 12 * 3_600_000;
const FOLLOW_DAYS = 45;

export type ResultsStatus = { youtube?: "ok" | "stats-only" | "api-off" | "reconnect"; instagram?: "ok" | "permission"; at?: string };

async function tokensFor(admin: SupabaseClient, brandId: string, platform: SocialPlatform): Promise<SocialTokens | null> {
  const { data: conn } = await admin.from("social_connections").select("id, enabled").eq("brand_id", brandId).eq("platform", platform).maybeSingle();
  if (!conn || !conn.enabled) return null;
  const { data: secret } = await admin.rpc("get_social_secret", { p_conn: conn.id });
  const tokens = parseTokens((secret as string) ?? null);
  if (!tokens) return null;
  const refreshed = await refreshIfNeeded(platform, tokens).catch(() => tokens);
  if (refreshed.accessToken !== tokens.accessToken) await admin.rpc("set_social_secret", { p_conn: conn.id, p_secret: JSON.stringify(refreshed) });
  return refreshed;
}

type Job = { brand_id: string; content_id: string; platform: ResultPlatform; external_post_id: string; updated_at: string; published_at?: string | null };

async function save(admin: SupabaseClient, job: Job, result: PostResult): Promise<void> {
  await admin.from("audit_logs").delete().eq("brand_id", job.brand_id).eq("action", RESULTS_ACTION).eq("entity_id", job.content_id).eq("details->>platform", job.platform);
  await admin.from("audit_logs").insert({ brand_id: job.brand_id, actor_type: "system", action: RESULTS_ACTION, entity_type: "content_item", entity_id: job.content_id, details: { ...result, postId: job.external_post_id, publishedAt: job.updated_at, at: new Date().toISOString() } });
}

async function saveStatus(admin: SupabaseClient, brandId: string, status: ResultsStatus): Promise<void> {
  const before = await readResultsStatus(admin, brandId);
  const next = { ...before, ...status, at: new Date().toISOString() };
  if (JSON.stringify({ ...before, at: "" }) === JSON.stringify({ ...next, at: "" })) return;
  await admin.from("audit_logs").delete().eq("brand_id", brandId).eq("action", RESULTS_STATUS_ACTION);
  await admin.from("audit_logs").insert({ brand_id: brandId, actor_type: "system", action: RESULTS_STATUS_ACTION, entity_type: "brand", details: next });
}

export async function readResultsStatus(admin: SupabaseClient, brandId: string): Promise<ResultsStatus> {
  const { data } = await admin.from("audit_logs").select("details").eq("brand_id", brandId).eq("action", RESULTS_STATUS_ACTION).order("id", { ascending: false }).limit(1);
  return ((data?.[0] as { details?: ResultsStatus } | undefined)?.details ?? {}) as ResultsStatus;
}

// The owner's "Check now" on the watch-time to-do: one small Analytics
// request at once (the results timer only asks when a published video is
// due, which can be hours away). The answer is saved like the timer's, so
// the to-do ticks itself off (or turns into "Connect YouTube again").
export type YouTubeProbe = { status: "ok" | "api-off" | "reconnect" | "not-connected" | "failed"; detail?: string };
export async function probeYouTubeAnalytics(admin: SupabaseClient, brandId: string): Promise<YouTubeProbe> {
  const tokens = await tokensFor(admin, brandId, "youtube").catch(() => null);
  if (!tokens) return { status: "not-connected" };
  const end = new Date().toISOString().slice(0, 10);
  const start = new Date(Date.now() - 7 * DAY).toISOString().slice(0, 10);
  const res = await fetch(youtubeChannelProbeUrl(start, end), { headers: { Authorization: `Bearer ${tokens.accessToken}` }, signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (!res) return { status: "failed", detail: "YouTube did not answer" };
  if (res.ok) {
    await saveStatus(admin, brandId, { youtube: "ok" });
    return { status: "ok" };
  }
  const body = await res.text().catch(() => "");
  const why = youtubeRefusal(res.status, body);
  if (why) {
    await saveStatus(admin, brandId, { youtube: why });
    return { status: why };
  }
  return { status: "failed", detail: `YouTube answered HTTP ${res.status}` };
}

// The same "Check now" for the Instagram results to-do: the insights of the
// newest Instagram post the app published (Instagram has no account-wide
// test for this permission). Saved like the timer's answer.
export type InstagramProbe = { status: "ok" | "permission" | "not-connected" | "no-post" | "failed"; detail?: string };
export async function probeInstagramInsights(admin: SupabaseClient, brandId: string): Promise<InstagramProbe> {
  const tokens = await tokensFor(admin, brandId, "instagram").catch(() => null);
  if (!tokens) return { status: "not-connected" };
  const { data: jobs } = await admin.from("publish_jobs").select("external_post_id").eq("brand_id", brandId).eq("platform", "instagram").eq("status", "published").not("external_post_id", "is", null).order("updated_at", { ascending: false }).limit(1);
  const mediaId = ((jobs ?? [])[0] as { external_post_id?: string } | undefined)?.external_post_id;
  if (!mediaId) return { status: "no-post" };
  const res = await fetch(`${instagramInsightsUrl(instagramHost(tokens.login), mediaId, INSTAGRAM_POST_METRICS)}&access_token=${encodeURIComponent(tokens.accessToken)}`, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (!res) return { status: "failed", detail: "Instagram did not answer" };
  if (res.ok) {
    await saveStatus(admin, brandId, { instagram: "ok" });
    return { status: "ok" };
  }
  const body = await res.text().catch(() => "");
  if (instagramNeedsPermission(res.status, body)) {
    await saveStatus(admin, brandId, { instagram: "permission" });
    return { status: "permission" };
  }
  return { status: "failed", detail: `Instagram answered HTTP ${res.status}` };
}

// The length of a post's video, from its scene plan (for the share watched on Instagram).
const planSeconds = (plan: unknown): number | null => {
  const total = (Array.isArray(plan) ? plan : []).reduce((s: number, sc: { seconds?: unknown }) => s + (typeof sc?.seconds === "number" ? sc.seconds : 0), 0);
  return total > 0 ? total : null;
};

export async function collectResults(admin: SupabaseClient, opts: { deadlineMs?: number } = {}): Promise<{ checked: number; saved: number }> {
  const deadline = Date.now() + (opts.deadlineMs ?? 40_000);
  const since = new Date(Date.now() - FOLLOW_DAYS * DAY).toISOString();
  const { data: rows } = await admin
    .from("publish_jobs")
    .select("brand_id, content_id, platform, external_post_id, updated_at, published_at")
    .eq("status", "published")
    .in("platform", ["youtube", "instagram"])
    .not("external_post_id", "is", null)
    .gte("updated_at", since)
    .order("updated_at", { ascending: false })
    .limit(400);
  const jobs = ((rows ?? []) as Job[]).filter((j) => j.external_post_id).map((j) => ({ ...j, updated_at: j.published_at ?? j.updated_at }));
  if (jobs.length === 0) return { checked: 0, saved: 0 };
  const { data: last } = await admin.from("audit_logs").select("entity_id, details, created_at").eq("action", RESULTS_ACTION).in("entity_id", [...new Set(jobs.map((j) => j.content_id))]).limit(2000);
  const fresh = new Set(((last ?? []) as { entity_id: string; details: { platform?: string } | null; created_at: string }[]).filter((r) => Date.now() - new Date(r.created_at).getTime() < REFRESH_MS).map((r) => `${r.entity_id}:${r.details?.platform}`));
  const due = jobs.filter((j) => !fresh.has(`${j.content_id}:${j.platform}`));
  let saved = 0;
  for (const brandId of [...new Set(due.map((j) => j.brand_id))]) {
    if (Date.now() > deadline) break;
    // YouTube: Analytics (share watched) for all of them in one request, the
    // plain statistics for any it has no row for yet (it lags a day or two).
    const yt = due.filter((j) => j.brand_id === brandId && j.platform === "youtube").slice(0, 50);
    if (yt.length > 0) {
      const tokens = await tokensFor(admin, brandId, "youtube").catch(() => null);
      if (tokens) {
        const auth = { Authorization: `Bearer ${tokens.accessToken}` };
        const ids = yt.map((j) => j.external_post_id);
        const start = yt.map((j) => j.updated_at.slice(0, 10)).sort()[0];
        const end = new Date().toISOString().slice(0, 10);
        let analytics = new Map<string, PostResult>();
        const res = await fetch(youtubeAnalyticsUrl(ids, start, end), { headers: auth, signal: AbortSignal.timeout(20_000) }).catch(() => null);
        if (res?.ok) {
          analytics = parseYouTubeAnalytics(await res.json().catch(() => null));
          await saveStatus(admin, brandId, { youtube: "ok" });
        } else if (res) {
          const why = youtubeRefusal(res.status, await res.text().catch(() => ""));
          await saveStatus(admin, brandId, { youtube: why ?? "stats-only" });
        }
        const missing = ids.filter((id) => !analytics.has(id));
        let stats = new Map<string, PostResult>();
        if (missing.length > 0) {
          const s = await fetch(youtubeStatsUrl(missing), { headers: auth, signal: AbortSignal.timeout(20_000) }).catch(() => null);
          if (s?.ok) stats = parseYouTubeStats(await s.json().catch(() => null));
        }
        for (const job of yt) {
          const result = analytics.get(job.external_post_id) ?? stats.get(job.external_post_id);
          if (result) {
            await save(admin, job, result);
            saved++;
          }
        }
      }
    }
    // Instagram: one request per post.
    const ig = due.filter((j) => j.brand_id === brandId && j.platform === "instagram").slice(0, 12);
    if (ig.length > 0 && Date.now() < deadline) {
      const tokens = await tokensFor(admin, brandId, "instagram").catch(() => null);
      if (tokens) {
        const host = instagramHost(tokens.login);
        const { data: items } = await admin.from("content_items").select("id, format, scene_plan").in("id", ig.map((j) => j.content_id));
        const info = new Map(((items ?? []) as { id: string; format: string; scene_plan: unknown }[]).map((i) => [i.id, i]));
        for (const job of ig) {
          if (Date.now() > deadline) break;
          const item = info.get(job.content_id);
          const video = item && !["carousel", "image", "text"].includes(item.format);
          const ask = (metrics?: string) => fetch(`${instagramInsightsUrl(host, job.external_post_id, metrics)}&access_token=${encodeURIComponent(tokens.accessToken)}`, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
          let res = await ask(video ? undefined : INSTAGRAM_POST_METRICS);
          let body = res ? await res.text().catch(() => "") : "";
          if (res && !res.ok && instagramNeedsPermission(res.status, body)) {
            await saveStatus(admin, brandId, { instagram: "permission" });
            break;
          }
          // A metric this kind of post does not have: ask for the common ones.
          if (res && !res.ok && video) {
            res = await ask(INSTAGRAM_POST_METRICS);
            body = res ? await res.text().catch(() => "") : "";
          }
          if (!res?.ok) continue;
          let json: unknown = null;
          try {
            json = JSON.parse(body);
          } catch {
            continue;
          }
          // A long video goes to Instagram as its teaser, whose length is not the video's.
          await save(admin, job, parseInstagramInsights(json, item?.format === "long_video" ? null : planSeconds(item?.scene_plan)));
          await saveStatus(admin, brandId, { instagram: "ok" });
          saved++;
        }
      }
    }
  }
  return { checked: due.length, saved };
}

// What has been learned for a brand, and the summary for prompts.
export async function readLearning(admin: SupabaseClient, brandId: string): Promise<{ learning: Learning; brief: string }> {
  const { data: rows } = await admin.from("audit_logs").select("entity_id, details").eq("brand_id", brandId).eq("action", RESULTS_ACTION).order("id", { ascending: false }).limit(1000);
  const byPost = new Map<string, Map<string, PostResult>>();
  for (const r of (rows ?? []) as { entity_id: string; details: (PostResult & { platform: string }) | null }[]) {
    if (!r.details?.platform) continue;
    const m = byPost.get(r.entity_id) ?? new Map<string, PostResult>();
    if (!m.has(r.details.platform)) m.set(r.details.platform, r.details);
    byPost.set(r.entity_id, m);
  }
  const ids = [...byPost.keys()];
  const posts: ResultPost[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data: items } = await admin.from("content_items").select("id, title, hook, format, scene_plan, content_pillars(name)").in("id", ids.slice(i, i + 200));
    for (const it of (items ?? []) as { id: string; title: string; hook: string | null; format: string; scene_plan: unknown; content_pillars: unknown }[]) {
      const pillar = Array.isArray(it.content_pillars) ? (it.content_pillars[0] as { name?: string } | undefined)?.name : (it.content_pillars as { name?: string } | null)?.name;
      posts.push({ id: it.id, title: it.title, hook: it.hook ?? "", pillar: pillar ?? null, format: it.format, series: seriesOf(it.title)?.name ?? null, seconds: planSeconds(it.scene_plan), publishedAt: null, results: [...(byPost.get(it.id)?.values() ?? [])] });
    }
  }
  const learning = learnFromResults(posts);
  return { learning, brief: resultsBrief(learning) };
}

// The summary for prompts, or "" (never fails a caller).
export async function resultsBriefFor(admin: SupabaseClient, brandId: string): Promise<string> {
  try {
    return (await readLearning(admin, brandId)).brief;
  } catch {
    return "";
  }
}
