import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { budgetForProvider, mayRead, READ_ACTION, readsByTarget, reserveFor, storageDayEnd, storageDayStart, type Decision, type DueJob, type ReadPurpose } from "./read-budget-core";

// The app's own count of what it reads from each storage today, and the
// rules for what may read (read-budget-core.ts). Records are audit_logs rows
// (one per read), written with the server role.

const admin = (): SupabaseClient | null => (adminConfigured() ? createAdminClient() : null);

type AssetInfo = { brandId: string; targetId: string | null; provider: string | null; bytes: number };

async function assetInfo(db: SupabaseClient, assetId: string): Promise<AssetInfo | null> {
  const { data: asset } = await db.from("media_assets").select("brand_id, storage_target_id, size_bytes").eq("id", assetId).maybeSingle();
  if (!asset) return null;
  const a = asset as { brand_id: string; storage_target_id: string | null; size_bytes: number | null };
  let provider: string | null = null;
  if (a.storage_target_id) {
    const { data: t } = await db.from("storage_targets").select("provider").eq("id", a.storage_target_id).maybeSingle();
    provider = (t as { provider?: string } | null)?.provider ?? null;
  }
  return { brandId: a.brand_id, targetId: a.storage_target_id, provider, bytes: Number(a.size_bytes ?? 0) };
}

// Today's reads per storage target.
export async function readsToday(db: SupabaseClient, brandId: string): Promise<Map<string, number>> {
  const { data } = await db.from("audit_logs").select("details").eq("brand_id", brandId).eq("action", READ_ACTION).gte("created_at", storageDayStart()).limit(5000);
  return readsByTarget((data ?? []) as { details: { target?: unknown; bytes?: unknown } | null }[]);
}

// What today's remaining scheduled posts will still read, per storage target.
export async function reserveToday(db: SupabaseClient, brandId: string): Promise<Map<string, number>> {
  const { data: jobs } = await db
    .from("publish_jobs")
    .select("content_id, platform")
    .eq("brand_id", brandId)
    .in("status", ["queued", "publishing"])
    .lt("scheduled_at", storageDayEnd())
    .limit(200);
  const rows = (jobs ?? []) as { content_id: string; platform: string }[];
  if (rows.length === 0) return new Map();
  const { data: items } = await db.from("content_items").select("id, format, video_asset_id, slide_asset_ids, voice_seconds").in("id", [...new Set(rows.map((r) => r.content_id))]);
  const byItem = new Map(((items ?? []) as { id: string; format: string; video_asset_id: string | null; slide_asset_ids: string[] | null; voice_seconds: number | null }[]).map((i) => [i.id, i]));
  // A long video's Instagram and Facebook posts read its teaser instead.
  const { data: teasers } = await db.from("media_assets").select("id, tags, size_bytes, storage_target_id").eq("brand_id", brandId).contains("tags", ["instagram-teaser"]).limit(200);
  const teaserOf = new Map<string, { size: number; target: string | null }>();
  for (const t of (teasers ?? []) as { tags: string[] | null; size_bytes: number | null; storage_target_id: string | null }[]) {
    const of = (t.tags ?? []).find((x) => x.startsWith("teaser-of:"))?.slice("teaser-of:".length);
    if (of) teaserOf.set(of, { size: Number(t.size_bytes ?? 0), target: t.storage_target_id });
  }
  const assetIds = [...new Set([...byItem.values()].flatMap((i) => [i.video_asset_id, ...(i.slide_asset_ids ?? [])]).filter((x): x is string => Boolean(x)))];
  const { data: assets } = assetIds.length ? await db.from("media_assets").select("id, size_bytes, storage_target_id").in("id", assetIds) : { data: [] };
  const sized = new Map(((assets ?? []) as { id: string; size_bytes: number | null; storage_target_id: string | null }[]).map((a) => [a.id, { size: Number(a.size_bytes ?? 0), target: a.storage_target_id }]));
  const due = new Map<string, DueJob[]>();
  const add = (target: string | null, job: DueJob) => {
    if (!target) return;
    due.set(target, [...(due.get(target) ?? []), job]);
  };
  for (const row of rows) {
    const item = byItem.get(row.content_id);
    if (!item) continue;
    const teaser = item.format === "long_video" && (row.platform === "instagram" || row.platform === "facebook") ? teaserOf.get(item.id) : undefined;
    if (teaser) {
      add(teaser.target, { platform: row.platform, bytes: teaser.size, shortVideo: true });
    } else if (item.video_asset_id && !["carousel", "image"].includes(item.format)) {
      const v = sized.get(item.video_asset_id);
      if (v) add(v.target, { platform: row.platform, bytes: v.size, shortVideo: Number(item.voice_seconds ?? 0) <= 60 });
    } else {
      for (const id of item.slide_asset_ids ?? []) {
        const s = sized.get(id);
        if (s) add(s.target, { platform: row.platform, bytes: s.size, shortVideo: false });
      }
    }
  }
  return new Map([...due].map(([target, jobs]) => [target, reserveFor(jobs)]));
}

// Whether a read of an asset for a purpose may go ahead now.
export async function checkRead(assetId: string, purpose: ReadPurpose, bytesOverride?: number): Promise<Decision> {
  const db = admin();
  if (!db) return { ok: true };
  try {
    const info = await assetInfo(db, assetId);
    if (!info?.targetId) return { ok: true };
    const budget = budgetForProvider(info.provider);
    if (budget === null || purpose === "publish") return { ok: true };
    const [used, reserve] = await Promise.all([readsToday(db, info.brandId), purpose === "render" ? Promise.resolve(new Map<string, number>()) : reserveToday(db, info.brandId)]);
    return mayRead({ budget, used: used.get(info.targetId) ?? 0, reserve: reserve.get(info.targetId) ?? 0 }, bytesOverride ?? info.bytes, purpose);
  } catch {
    // The count is a guard; if it cannot be read, the read goes ahead.
    return { ok: true };
  }
}

// Records a read of an asset (its whole size unless told otherwise; `times`
// for a file fetched more than once, such as a Reel and its Story).
export async function noteRead(assetId: string, purpose: ReadPurpose, opts: { bytes?: number; times?: number } = {}): Promise<void> {
  const db = admin();
  if (!db) return;
  try {
    const info = await assetInfo(db, assetId);
    if (!info?.targetId || budgetForProvider(info.provider) === null) return;
    const bytes = Math.round((opts.bytes ?? info.bytes) * Math.max(1, opts.times ?? 1));
    if (!(bytes > 0)) return;
    await db.from("audit_logs").insert({ brand_id: info.brandId, actor_type: "system", action: READ_ACTION, entity_type: "media_asset", entity_id: assetId, details: { target: info.targetId, bytes, purpose } });
  } catch {
    // Counting never stops a read.
  }
}

// For the Storage page and the post page: each budgeted storage's day so far.
export type BudgetView = { targetId: string; name: string; budget: number; used: number; reserve: number; previewsPaused: boolean };
export async function budgetView(db: SupabaseClient, brandId: string): Promise<BudgetView[]> {
  const { data: targets } = await db.from("storage_targets").select("id, name, provider, enabled").eq("brand_id", brandId);
  const budgeted = ((targets ?? []) as { id: string; name: string; provider: string; enabled: boolean }[]).filter((t) => budgetForProvider(t.provider) !== null);
  if (budgeted.length === 0) return [];
  const [used, reserve] = await Promise.all([readsToday(db, brandId), reserveToday(db, brandId)]);
  return budgeted.map((t) => {
    const budget = budgetForProvider(t.provider) as number;
    const state = { budget, used: used.get(t.id) ?? 0, reserve: reserve.get(t.id) ?? 0 };
    return { targetId: t.id, name: t.name, ...state, previewsPaused: !mayRead(state, 3_000_000, "preview").ok };
  });
}

// The videos waiting to be published in the next seven days, per storage
// target: the downloads each storage still has ahead of it.
export async function pendingByTarget(db: SupabaseClient, brandId: string): Promise<Map<string, number>> {
  const until = new Date(Date.now() + 7 * 86_400_000).toISOString();
  const { data: jobs } = await db.from("publish_jobs").select("content_id").eq("brand_id", brandId).in("status", ["queued", "publishing"]).lt("scheduled_at", until).limit(300);
  const ids = [...new Set(((jobs ?? []) as { content_id: string }[]).map((j) => j.content_id))];
  const perPost = new Map<string, number>();
  for (const j of (jobs ?? []) as { content_id: string }[]) perPost.set(j.content_id, (perPost.get(j.content_id) ?? 0) + 1);
  if (ids.length === 0) return new Map();
  const { data: items } = await db.from("content_items").select("id, video_asset_id").in("id", ids);
  const videoOf = new Map(((items ?? []) as { id: string; video_asset_id: string | null }[]).filter((i) => i.video_asset_id).map((i) => [i.video_asset_id as string, i.id]));
  if (videoOf.size === 0) return new Map();
  const { data: assets } = await db.from("media_assets").select("id, size_bytes, storage_target_id").in("id", [...videoOf.keys()]);
  const out = new Map<string, number>();
  for (const a of (assets ?? []) as { id: string; size_bytes: number | null; storage_target_id: string | null }[]) {
    if (!a.storage_target_id) continue;
    const reads = perPost.get(videoOf.get(a.id) ?? "") ?? 1;
    out.set(a.storage_target_id, (out.get(a.storage_target_id) ?? 0) + Number(a.size_bytes ?? 0) * reads);
  }
  return out;
}
