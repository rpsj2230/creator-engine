import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { credentialsFor, loadTargets, removeStored, type TargetRow } from "./index";
import { deleteObject, purgeHidden } from "./s3";
import {
  AUTO_EVERY_HOURS,
  CLEANUP_RUN_ACTION,
  CLEANUP_SETTINGS_ACTION,
  DEFAULT_CLEANUP,
  parseCleanupSettings,
  planCleanup,
  type CleanAsset,
  type CleanJob,
  type CleanPost,
  type CleanupGroup,
  type CleanupPlan,
  type CleanupSettings,
} from "./cleanup-core";

// Frees storage: removes the app's own videos and voiceovers that are no
// longer needed (earlier builds no post uses, rejected posts' files after a
// week, and, if the owner chose, published posts' files some days after they
// went out on every channel), then the hidden data the storage still keeps.

export async function readCleanupSettings(db: SupabaseClient, brandId: string): Promise<CleanupSettings> {
  const { data } = await db.from("audit_logs").select("details").eq("brand_id", brandId).eq("action", CLEANUP_SETTINGS_ACTION).order("id", { ascending: false }).limit(1);
  const row = (data ?? [])[0] as { details?: unknown } | undefined;
  return row ? parseCleanupSettings(row.details) : DEFAULT_CLEANUP;
}

export type LastCleanup = { at: string; files: number; bytes: number; hiddenBytes: number; by: string } | null;
export async function lastCleanup(db: SupabaseClient, brandId: string): Promise<LastCleanup> {
  const { data } = await db.from("audit_logs").select("created_at, details").eq("brand_id", brandId).eq("action", CLEANUP_RUN_ACTION).order("id", { ascending: false }).limit(1);
  const row = (data ?? [])[0] as { created_at: string; details: { files?: number; bytes?: number; hiddenBytes?: number; by?: string } } | undefined;
  if (!row) return null;
  return { at: row.created_at, files: Number(row.details?.files ?? 0), bytes: Number(row.details?.bytes ?? 0), hiddenBytes: Number(row.details?.hiddenBytes ?? 0), by: String(row.details?.by ?? "app") };
}

const ASSET_COLUMNS = "id, kind, title, size_bytes, tags, created_at, uploaded_by, storage_path, storage_target_id, external_id";

export async function loadCleanupPlan(admin: SupabaseClient, brandId: string, settings: CleanupSettings, now = Date.now()): Promise<CleanupPlan> {
  const [{ data: assets }, { data: posts }, { data: kit }, { data: campaigns }] = await Promise.all([
    admin.from("media_assets").select(ASSET_COLUMNS).eq("brand_id", brandId).in("kind", ["video", "audio"]).limit(20000),
    admin.from("content_items").select("id, status, updated_at, video_asset_id, voiceover_asset_id, slide_asset_ids").eq("brand_id", brandId).limit(20000),
    admin.from("brand_kits").select("logo_asset_id, watermark_asset_id, cover_asset_id, avatar_asset_id, music_asset_id").eq("brand_id", brandId).maybeSingle(),
    admin.from("campaigns").select("id").eq("brand_id", brandId).limit(5000),
  ]);
  const keep = new Set<string>(Object.values((kit ?? {}) as Record<string, string | null>).filter((v): v is string => Boolean(v)));
  const campaignIds = ((campaigns ?? []) as { id: string }[]).map((c) => c.id);
  if (campaignIds.length > 0) {
    const { data: used } = await admin.from("campaign_assets").select("asset_id").in("campaign_id", campaignIds).limit(20000);
    for (const r of (used ?? []) as { asset_id: string }[]) keep.add(r.asset_id);
  }
  const published = ((posts ?? []) as CleanPost[]).filter((p) => p.status === "published").map((p) => p.id);
  let jobs: CleanJob[] = [];
  if (settings.publishedDays && published.length > 0) {
    const { data } = await admin.from("publish_jobs").select("content_id, status, published_at, updated_at").in("content_id", published).limit(20000);
    jobs = (data ?? []) as CleanJob[];
  }
  return planCleanup({ assets: (assets ?? []) as CleanAsset[], posts: (posts ?? []) as CleanPost[], jobs, keep, settings, now });
}

// Runs a few at a time, so a few hundred files take seconds, not minutes.
async function inBatches<T>(items: T[], size: number, deadline: number, run: (item: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length && Date.now() < deadline; i += size) await Promise.all(items.slice(i, i + size).map(run));
}

export type CleanupResult = { files: number; bytes: number; hiddenBytes: number; failed: number; left: number };

export async function runCleanup(admin: SupabaseClient, brandId: string, opts: { groups: CleanupGroup[]; settings: CleanupSettings; deadline: number; by: "owner" | "app" }): Promise<CleanupResult> {
  const plan = await loadCleanupPlan(admin, brandId, opts.settings);
  const chosen = opts.groups.flatMap((g) => plan[g].assets);
  const targets = await loadTargets(admin, brandId);
  const byId = new Map<string, TargetRow>(targets.map((t) => [t.id, t]));
  const creds = new Map<string, Awaited<ReturnType<typeof credentialsFor>>>();
  const result: CleanupResult = { files: 0, bytes: 0, hiddenBytes: 0, failed: 0, left: 0 };
  const removed: string[] = [];
  await inBatches(chosen, 8, opts.deadline, async (a) => {
    try {
      const target = a.storage_target_id ? byId.get(a.storage_target_id) : undefined;
      if (target && target.provider !== "google_drive" && target.provider !== "box") {
        if (!creds.has(target.id)) creds.set(target.id, await credentialsFor(target));
        await deleteObject(creds.get(target.id)!, a.storage_path as string);
      } else {
        await removeStored(admin, brandId, a);
      }
      removed.push(a.id);
      result.files += 1;
      result.bytes += Number(a.size_bytes ?? 0);
    } catch (error) {
      result.failed += 1;
      console.error(`clean-up ${a.id}: ${error instanceof Error ? error.message : "could not remove"}`);
    }
  });
  // The records go once their files are gone; a post's link to them clears itself.
  for (let i = 0; i < removed.length; i += 200) await admin.from("media_assets").delete().in("id", removed.slice(i, i + 200));
  result.left = chosen.length - result.files - result.failed;
  // Then the hidden data: files deleted earlier that the storage only hid.
  for (const t of targets) {
    if (Date.now() > opts.deadline - 5_000) break;
    if (t.provider === "google_drive" || t.provider === "box" || !t.bucket) continue;
    try {
      const freed = await purgeHidden(creds.get(t.id) ?? (await credentialsFor(t)), `${brandId}/`, opts.deadline - 2_000);
      result.hiddenBytes += freed.bytes;
    } catch (error) {
      console.error(`clean-up hidden ${t.id}: ${error instanceof Error ? error.message : "could not list"}`);
    }
  }
  await admin.from("audit_logs").insert({
    brand_id: brandId,
    actor_type: opts.by === "owner" ? "user" : "system",
    action: CLEANUP_RUN_ACTION,
    entity_type: "brand",
    entity_id: brandId,
    details: { groups: opts.groups, files: result.files, bytes: result.bytes, hiddenBytes: result.hiddenBytes, failed: result.failed, left: result.left, by: opts.by, posts: opts.groups.flatMap((g) => plan[g].posts).slice(0, 500) },
  });
  return result;
}

// The worker's automatic clean-up, for brands whose owner switched it on, at
// most every few hours.
export async function cleanupSweep(admin: SupabaseClient, deadline: number): Promise<number> {
  const { data: brands } = await admin.from("brands").select("id");
  let freed = 0;
  for (const b of (brands ?? []) as { id: string }[]) {
    if (Date.now() > deadline - 20_000) break;
    const settings = await readCleanupSettings(admin, b.id);
    if (!settings.auto) continue;
    const last = await lastCleanup(admin, b.id);
    if (last && Date.now() - Date.parse(last.at) < AUTO_EVERY_HOURS * 3_600_000) continue;
    const r = await runCleanup(admin, b.id, { groups: ["earlier", "rejected", "published"], settings, deadline, by: "app" });
    freed += r.bytes + r.hiddenBytes;
  }
  return freed;
}
