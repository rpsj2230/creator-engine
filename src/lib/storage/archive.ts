import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { credentialsFor, loadTargets, secretFor, usageByTarget, type TargetRow } from "./index";
import { deleteObject, presignRead, presignUpload } from "./s3";
import { TeraboxClient } from "./terabox";
import {
  CHECK_EVERY_HOURS,
  DEFAULT_ARCHIVE_DAYS,
  RECHECK_AFTER_FAILURE_HOURS,
  ARCHIVE_HEALTH_ACTION,
  ARCHIVE_SETTINGS_ACTION,
  KIND_TEXT,
  TeraboxError,
  archiveHealth,
  archivePath,
  dueForArchive,
  isArchiveProvider,
  isS3Provider,
  parseArchiveSettings,
  type ArchiveHealth,
  type ArchiveJob,
  type ArchivePost,
  type ArchiveSettings,
  type FailureKind,
  type HealthEntry,
  inArchiveNight,
} from "./terabox-core";

// The TeraBox archive: published videos move from the main storage to the
// owner's TeraBox some days after they went out on every channel, and still
// play in the app. Each move is copy → check → switch → delete, so a failure
// at any step leaves the video where it was, still working.

export const ARCHIVE_RUN_ACTION = "storage.archive";
export const ARCHIVED_TAG = "archived";

export function archiveTarget(targets: TargetRow[]): TargetRow | null {
  return targets.find((t) => isArchiveProvider(t.provider)) ?? null;
}

export async function teraboxFor(target: TargetRow): Promise<TeraboxClient> {
  const secret = await secretFor(target);
  if (!secret.cookie) throw new TeraboxError("login", "No TeraBox login is saved.");
  return new TeraboxClient(secret.cookie);
}

export async function readArchiveSettings(db: SupabaseClient, brandId: string): Promise<ArchiveSettings> {
  const { data } = await db.from("audit_logs").select("details").eq("brand_id", brandId).eq("action", ARCHIVE_SETTINGS_ACTION).order("id", { ascending: false }).limit(1);
  const row = (data ?? [])[0] as { details?: unknown } | undefined;
  // No choice saved yet: the default. A saved "paused" stays paused.
  return row ? parseArchiveSettings(row.details) : { afterDays: DEFAULT_ARCHIVE_DAYS };
}

export async function readArchiveHealth(db: SupabaseClient, brandId: string): Promise<ArchiveHealth> {
  const { data } = await db.from("audit_logs").select("created_at, details").eq("brand_id", brandId).eq("action", ARCHIVE_HEALTH_ACTION).order("id", { ascending: false }).limit(12);
  const entries = ((data ?? []) as { created_at: string; details: { ok?: boolean; kind?: FailureKind; message?: string } }[]).map(
    (r): HealthEntry => ({ ok: r.details?.ok === true, kind: r.details?.kind, message: r.details?.message, at: r.created_at }),
  );
  return archiveHealth(entries);
}

// Records how a TeraBox call went, then raises or clears the owner's alert.
export async function recordArchiveHealth(admin: SupabaseClient, brandId: string, outcome: { ok: true } | { ok: false; error: unknown }): Promise<ArchiveHealth> {
  const details = outcome.ok
    ? { ok: true }
    : {
        ok: false,
        kind: outcome.error instanceof TeraboxError ? outcome.error.kind : "changed",
        message: (outcome.error instanceof Error ? outcome.error.message : String(outcome.error)).slice(0, 300),
      };
  await admin.from("audit_logs").insert({ brand_id: brandId, actor_type: "system", action: ARCHIVE_HEALTH_ACTION, entity_type: "brand", entity_id: brandId, details });
  const health = await readArchiveHealth(admin, brandId);
  const { raiseAlert, clearAlert } = await import("@/lib/alerts-server");
  const { ALERT_KEYS } = await import("@/lib/alerts");
  if (health.state === "broken" && health.kind) {
    const text = KIND_TEXT[health.kind];
    await raiseAlert(admin, brandId, { key: ALERT_KEYS.terabox, title: `${ALERT_KEYS.terabox} ${text.title}`, body: `${text.fix} Videos already in TeraBox are safe; new ones stay in your main storage until this is fixed.`, link: "/needs-me#channels", severity: "warning", everyHours: 24 });
  } else if (health.state === "ok") {
    await clearAlert(admin, brandId, ALERT_KEYS.terabox);
  }
  return health;
}

async function lastHealth(admin: SupabaseClient, brandId: string): Promise<{ at: number; ok: boolean } | null> {
  const { data } = await admin.from("audit_logs").select("created_at, details").eq("brand_id", brandId).eq("action", ARCHIVE_HEALTH_ACTION).order("id", { ascending: false }).limit(1);
  const row = (data ?? [])[0] as { created_at?: string; details?: { ok?: boolean } } | undefined;
  return row?.created_at ? { at: Date.parse(row.created_at), ok: row.details?.ok === true } : null;
}

// The daily check: the login works, and one archived video still plays in
// the app (its start is read back the way the player reads it).
export async function checkArchive(admin: SupabaseClient, brandId: string, box: TargetRow): Promise<{ passed: boolean; message?: string; health: ArchiveHealth }> {
  try {
    const client = await teraboxFor(box);
    await client.checkLogin();
    const { data } = await admin.from("media_assets").select("storage_path, external_id, size_bytes").eq("brand_id", brandId).eq("storage_target_id", box.id).not("size_bytes", "is", null).order("created_at", { ascending: false }).limit(1);
    const sample = (data ?? [])[0] as { storage_path: string; external_id: string | null; size_bytes: number } | undefined;
    if (sample) await client.verifyPlayback(sample.external_id, sample.storage_path, { size: Number(sample.size_bytes) });
    return { passed: true, health: await recordArchiveHealth(admin, brandId, { ok: true }) };
  } catch (error) {
    return { passed: false, message: error instanceof Error ? error.message : String(error), health: await recordArchiveHealth(admin, brandId, { ok: false, error }) };
  }
}

type AssetRow = { id: string; storage_path: string; storage_target_id: string; size_bytes: number | null; tags: string[] | null; mime_type: string | null };

// What is due to move now, and what is already in the archive.
export async function archivePlan(db: SupabaseClient, brandId: string, afterDays: number, now = Date.now()) {
  const targets = await loadTargets(db, brandId);
  const s3Ids = targets.filter((t) => isS3Provider(t.provider)).map((t) => t.id);
  const { data: posts } = await db.from("content_items").select("id, title, status, video_asset_id").eq("brand_id", brandId).eq("status", "published").not("video_asset_id", "is", null).limit(5000);
  const list = (posts ?? []) as ArchivePost[];
  const videoIds = list.map((p) => p.video_asset_id as string);
  const assets: AssetRow[] = [];
  for (let i = 0; i < videoIds.length; i += 300) {
    const { data } = await db.from("media_assets").select("id, storage_path, storage_target_id, size_bytes, tags, mime_type").in("id", videoIds.slice(i, i + 300));
    assets.push(...((data ?? []) as AssetRow[]));
  }
  const onS3 = new Set(assets.filter((a) => a.storage_target_id && s3Ids.includes(a.storage_target_id)).map((a) => a.id));
  const jobs: ArchiveJob[] = [];
  const ids = list.map((p) => p.id);
  for (let i = 0; i < ids.length; i += 300) {
    const { data } = await db.from("publish_jobs").select("content_id, status, published_at, updated_at").in("content_id", ids.slice(i, i + 300));
    jobs.push(...((data ?? []) as ArchiveJob[]));
  }
  const due = dueForArchive(list, jobs, onS3, afterDays, now);
  const byId = new Map(assets.map((a) => [a.id, a]));
  return { due: due.map((d) => ({ ...d, asset: byId.get(d.post.video_asset_id as string)! })), targets };
}

export type ArchiveResult = { moved: number; bytes: number; failed: number; left: number; error?: string };

// Moves due videos until the deadline. Stops at the first TeraBox failure
// (recorded for the owner); a failure never loses a video.
export async function moveDueVideos(admin: SupabaseClient, brandId: string, opts: { deadline: number; max?: number; afterDays: number }): Promise<ArchiveResult> {
  const { due, targets } = await archivePlan(admin, brandId, opts.afterDays);
  const box = archiveTarget(targets);
  const result: ArchiveResult = { moved: 0, bytes: 0, failed: 0, left: due.length };
  if (!box || !box.enabled || due.length === 0) return result;
  let client: TeraboxClient;
  try {
    client = await teraboxFor(box);
    await client.checkLogin();
  } catch (error) {
    await recordArchiveHealth(admin, brandId, { ok: false, error });
    return { ...result, failed: 1, error: error instanceof Error ? error.message : String(error) };
  }
  const byId = new Map(targets.map((t) => [t.id, t]));
  const { brandSchedule } = await import("@/lib/social/queue-publishing");
  const { dateInZone } = await import("@/lib/content/posting-schedule");
  const zone = (await brandSchedule(admin, brandId, null)).timezone;
  for (const item of due.slice(0, opts.max ?? 20)) {
    if (Date.now() > opts.deadline - 30_000) break;
    const from = byId.get(item.asset.storage_target_id);
    if (!from) continue;
    try {
      // Archiving can wait: it yields to today's scheduled posts.
      const { checkRead, noteRead } = await import("./read-budget");
      if (!(await checkRead(item.asset.id, "background")).ok) break;
      const creds = await credentialsFor(from);
      const read = await fetch(await presignRead(creds, item.asset.storage_path), { signal: AbortSignal.timeout(120_000) });
      await noteRead(item.asset.id, "background");
      if (!read.ok) throw new Error(`The video could not be read from ${from.name} (HTTP ${read.status}).`);
      const bytes = new Uint8Array(await read.arrayBuffer());
      const saved = await client.upload(archivePath(item.post, dateInZone(new Date(item.firstOut), zone)), bytes, opts.deadline - 10_000);
      const check = await client.meta(saved.path);
      if (!check || check.size !== bytes.length) throw new TeraboxError("changed", `TeraBox holds ${check ? check.size : "no"} bytes of the video instead of ${bytes.length}.`);
      // Played back from TeraBox the way the app's player does, before anything
      // changes: the start and the end must match the original exactly.
      try {
        const piece = Math.min(64 * 1024, bytes.length);
        await client.verifyPlayback(check.fsId, check.path, { size: bytes.length, head: bytes.subarray(0, piece), tail: bytes.subarray(bytes.length - piece) });
      } catch (error) {
        await client.remove([check.path]).catch(() => undefined);
        throw error instanceof TeraboxError ? new TeraboxError(error.kind, `The video was saved in TeraBox but did not play back correctly, so it stays in your main storage. ${error.message}`) : error;
      }
      const tags = [...new Set([...(item.asset.tags ?? []), ARCHIVED_TAG])];
      const { data: switched, error } = await admin
        .from("media_assets")
        .update({ storage_target_id: box.id, storage_path: check.path, external_id: check.fsId, tags })
        .eq("id", item.asset.id)
        .eq("storage_target_id", from.id)
        .select("id");
      if (error || (switched ?? []).length === 0) {
        // Something else changed the record meanwhile: the TeraBox copy goes, the original stays.
        await client.remove([check.path]).catch(() => undefined);
        throw new Error("The video's record changed during the move; it was left where it was.");
      }
      await deleteObject(creds, item.asset.storage_path).catch((e) => console.error(`archive: ${item.asset.id} left on ${from.name}: ${e instanceof Error ? e.message : e}`));
      result.moved += 1;
      result.bytes += bytes.length;
    } catch (error) {
      result.failed += 1;
      result.error = error instanceof Error ? error.message : String(error);
      if (error instanceof TeraboxError) {
        await recordArchiveHealth(admin, brandId, { ok: false, error });
        break;
      }
    }
  }
  result.left = due.length - result.moved;
  if (result.moved > 0 && !result.error) await recordArchiveHealth(admin, brandId, { ok: true });
  if (result.moved > 0 || result.failed > 0) {
    await admin.from("audit_logs").insert({ brand_id: brandId, actor_type: "system", action: ARCHIVE_RUN_ACTION, entity_type: "brand", entity_id: brandId, details: { moved: result.moved, bytes: result.bytes, failed: result.failed, left: result.left, error: result.error?.slice(0, 300) ?? null } });
  }
  return result;
}

// Brings an archived video back to the main storage (to post it again).
export async function bringBack(admin: SupabaseClient, brandId: string, assetId: string): Promise<{ ok: boolean; message: string }> {
  const { data: asset } = await admin.from("media_assets").select("id, storage_path, storage_target_id, external_id, size_bytes, tags, mime_type, title").eq("id", assetId).eq("brand_id", brandId).maybeSingle();
  if (!asset?.storage_path) return { ok: false, message: "That video was not found." };
  const targets = await loadTargets(admin, brandId);
  const box = targets.find((t) => t.id === asset.storage_target_id && isArchiveProvider(t.provider));
  if (!box) return { ok: false, message: "That video is not in the TeraBox archive." };
  const used = await usageByTarget(admin, brandId);
  const size = Number(asset.size_bytes ?? 0);
  const main = targets.find((t) => t.enabled && isS3Provider(t.provider) && Number(t.capacity_bytes) - (used.get(t.id) ?? 0) > size);
  if (!main) return { ok: false, message: "Your main storage has no room for it. Free up space on the Storage page first." };
  try {
    const client = await teraboxFor(box);
    const bytes = await client.download(asset.external_id ?? null, asset.storage_path);
    const key = `${brandId}/${crypto.randomUUID()}.mp4`;
    const creds = await credentialsFor(main);
    const put = await fetch(await presignUpload(creds, key, asset.mime_type ?? "video/mp4"), { method: "PUT", headers: { "Content-Type": asset.mime_type ?? "video/mp4" }, body: new Blob([new Uint8Array(bytes)]) });
    if (!put.ok) throw new Error(`${main.name} refused the upload (HTTP ${put.status}).`);
    const tags = ((asset.tags ?? []) as string[]).filter((t) => t !== ARCHIVED_TAG);
    await admin.from("media_assets").update({ storage_target_id: main.id, storage_path: key, external_id: null, size_bytes: bytes.length, tags }).eq("id", asset.id);
    await client.remove([asset.storage_path]).catch(() => undefined);
    await recordArchiveHealth(admin, brandId, { ok: true });
    return { ok: true, message: `The video is back in ${main.name} and can be posted again.` };
  } catch (error) {
    if (error instanceof TeraboxError) await recordArchiveHealth(admin, brandId, { ok: false, error });
    return { ok: false, message: `It could not be brought back: ${error instanceof Error ? error.message : String(error)}` };
  }
}

// The worker's pass: for each brand with a TeraBox archive, a health check
// every few hours (so an expired login is noticed even with nothing to move),
// then the videos that are due.
export async function archiveSweep(admin: SupabaseClient, deadline: number): Promise<{ moved: number; checked: number }> {
  const { data: rows } = await admin.from("storage_targets").select("brand_id").eq("provider", "terabox").eq("enabled", true);
  const brands = [...new Set(((rows ?? []) as { brand_id: string }[]).map((r) => r.brand_id))];
  let moved = 0;
  let checked = 0;
  for (const brandId of brands) {
    if (Date.now() > deadline - 30_000) break;
    const health = await readArchiveHealth(admin, brandId);
    const last = await lastHealth(admin, brandId);
    const waitHours = !last ? 0 : last.ok || health.state === "broken" ? CHECK_EVERY_HOURS : RECHECK_AFTER_FAILURE_HOURS;
    const due = !last || Date.now() - last.at >= waitHours * 3_600_000;
    // A broken archive is only retried at the check interval, not every pass.
    if (health.state === "broken" && !due) continue;
    const settings = await readArchiveSettings(admin, brandId);
    // Videos move once a night (1 to 5 am, the brand's time), not on every pass.
    const { brandSchedule } = await import("@/lib/social/queue-publishing");
    const zone = (await brandSchedule(admin, brandId, null)).timezone;
    if (settings.afterDays && inArchiveNight(new Date(), zone)) {
      const r = await moveDueVideos(admin, brandId, { deadline, max: 10, afterDays: settings.afterDays });
      moved += r.moved;
      if (r.moved > 0 || r.failed > 0) continue;
    }
    if (due) {
      checked += 1;
      const box = archiveTarget(await loadTargets(admin, brandId));
      if (box) await checkArchive(admin, brandId, box);
    }
  }
  return { moved, checked };
}
