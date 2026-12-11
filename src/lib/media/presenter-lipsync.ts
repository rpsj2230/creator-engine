import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FRAME_SIZES } from "@/lib/brand-kit/overlay";
import { prepareGeneratedUpload, registerGeneratedAsset, removeStored } from "@/lib/storage";
import { parseIdentity } from "@/lib/brand-kit/identity";
import { circleLayout, lipsyncPlan, lipsyncWorkers, partWork, pickLook, prepareJobs, presenterBoardArea, PRESENTER_TAG, withLookChange, type LipsyncKind, type LipsyncPlan, type PresenterSettings } from "./presenter-core";
import { updatePresenter } from "./presenter";
import { GPU_LEASE_MINUTES, partAbandoned, partOpen, type GpuProvider } from "./presenter-gpu-core";
import type { PresenterPartJob, RenderPresenter } from "./render-job";

// The owner's lip-sync, made in parts side by side (migration 0040): planned
// when a post is voiced in the owner's cloned voice, made by the presenter
// workflow (several GitHub jobs at once, each taking the next part waiting),
// and laid into the video by the render worker once every part is done.
//
// Until migration 0040 is run the tables do not exist: every read here then
// answers "nothing", and videos are made without the presenter.

export type LipsyncStatus = "working" | "ready" | "failed";
export type LipsyncRow = {
  id: string;
  brand_id: string;
  content_id: string;
  voiceover_asset_id: string;
  look_id: string;
  plan: LipsyncPlan;
  status: LipsyncStatus;
  error: string | null;
  created_at: string;
};
export type LipsyncPartRow = {
  lipsync_id: string;
  part: number;
  kind: LipsyncKind;
  fps: number;
  start_frame: number;
  end_frame: number;
  status: "waiting" | "working" | "done" | "failed";
  tries: number;
  claimed_at: string | null;
  asset_id: string | null;
  error: string | null;
  // Who took it (migration 0041): a graphics card's run, with a lease.
  provider?: string | null;
  gpu_run_id?: string | null;
  lease_until?: string | null;
  output_path?: string | null;
  output_target_id?: string | null;
};

// A part takes about 45 minutes; one taken longer ago than this was cut short
// (a run cancelled or timed out) and is offered again, a few times at most.
export const PART_STUCK_MINUTES = 150;
export const PART_MAX_TRIES = 3;
// A lip-sync still unfinished after this long is given up: the video is made
// without the presenter rather than wait any longer.
export const LIPSYNC_GIVE_UP_HOURS = 30;

const LIPSYNC_COLUMNS = "id, brand_id, content_id, voiceover_asset_id, look_id, plan, status, error, created_at";
const PART_COLUMNS = "lipsync_id, part, kind, fps, start_frame, end_frame, status, tries, claimed_at, asset_id, error";
const GPU_COLUMNS = "provider, gpu_run_id, lease_until, output_path, output_target_id";

// Whether migration 0041 (graphics cards) was run: asked once per instance.
// Without it, parts are taken by GitHub's runners alone, as before.
let gpuColumns: boolean | null = null;
export async function partsHaveLeases(admin: SupabaseClient): Promise<boolean> {
  if (gpuColumns === null) {
    const { error } = await admin.from("presenter_lipsync_parts").select("lease_until").limit(1);
    gpuColumns = !error;
  }
  return gpuColumns;
}
const partColumns = async (admin: SupabaseClient) => ((await partsHaveLeases(admin)) ? `${PART_COLUMNS}, ${GPU_COLUMNS}` : PART_COLUMNS);

// The lip-sync of a post's current voiceover, if one was started.
export async function lipsyncFor(admin: SupabaseClient, contentId: string, voiceoverAssetId: string): Promise<LipsyncRow | null> {
  const { data, error } = await admin.from("presenter_lipsync").select(LIPSYNC_COLUMNS).eq("content_id", contentId).eq("voiceover_asset_id", voiceoverAssetId).maybeSingle();
  if (error) return null;
  return (data as LipsyncRow | null) ?? null;
}

// Posts among these whose lip-sync is still being made: the render queue
// leaves them until it is done (or given up).
export async function lipsyncBusy(admin: SupabaseClient, contentIds: string[]): Promise<Set<string>> {
  if (contentIds.length === 0) return new Set();
  const { data, error } = await admin.from("presenter_lipsync").select("content_id, created_at").eq("status", "working").in("content_id", contentIds);
  if (error) return new Set();
  const cutoff = Date.now() - LIPSYNC_GIVE_UP_HOURS * 3_600_000;
  return new Set(((data ?? []) as { content_id: string; created_at: string }[]).filter((r) => Date.parse(r.created_at) > cutoff).map((r) => r.content_id));
}

type Post = { id: string; brand_id: string; voiceover_asset_id: string | null; scene_plan: unknown; format?: string | null };

// Starts the lip-sync of a post's voiceover: picks the next look, plans the
// parts and starts the presenter workflow. Returns the existing one when it
// was already started (a second call changes nothing).
export async function startLipsync(admin: SupabaseClient, post: Post, presenter: PresenterSettings): Promise<LipsyncRow | null> {
  if (!post.voiceover_asset_id) return null;
  const existing = await lipsyncFor(admin, post.id, post.voiceover_asset_id);
  if (existing) return existing;
  const wide = post.format === "long_video";
  const look = pickLook(presenter, { wide });
  if (!look) return null;
  const rows = (Array.isArray(post.scene_plan) ? post.scene_plan : []) as { seconds?: unknown; chapter?: unknown }[];
  const sceneSeconds = rows.map((r) => (Number(r.seconds) > 0 ? Number(r.seconds) : 1));
  if (sceneSeconds.length === 0) return null;
  const chapters = rows.map((r) => typeof r.chapter === "string" && r.chapter.trim().length > 0);
  const plan = lipsyncPlan({ sceneSeconds, chapters, frame: wide ? FRAME_SIZES.wide : FRAME_SIZES.vertical, corner: presenter.corner });
  if (plan.parts.length === 0) return null;

  const { data, error } = await admin
    .from("presenter_lipsync")
    .insert({ brand_id: post.brand_id, content_id: post.id, voiceover_asset_id: post.voiceover_asset_id, look_id: look.id, plan })
    .select(LIPSYNC_COLUMNS)
    .maybeSingle();
  // Started by someone else a moment ago (the pair is unique): theirs stands.
  if (error || !data) return lipsyncFor(admin, post.id, post.voiceover_asset_id);
  const row = data as LipsyncRow;
  const { error: partsError } = await admin.from("presenter_lipsync_parts").insert(
    plan.parts.map((p) => ({ lipsync_id: row.id, part: p.part, kind: p.kind, fps: p.fps, start_frame: p.start, end_frame: p.end })),
  );
  if (partsError) {
    await admin.from("presenter_lipsync").delete().eq("id", row.id);
    throw new Error(`Could not plan the lip-sync: ${partsError.message}`);
  }
  await updatePresenter(admin, post.brand_id, (p) => withLookChange(p, look.id, { lastUsedAt: new Date().toISOString() }));
  await startPresenterRun();
  return row;
}

// Starts the presenter workflow (or leaves the run already waiting to start).
export async function startPresenterRun(): Promise<void> {
  try {
    const { startPresenterWorker } = await import("@/lib/worker-dispatch");
    const result = await startPresenterWorker();
    if (!result.started && result.reason) console.log(`presenter run: ${result.reason}`);
  } catch (error) {
    console.error(`presenter run: ${error instanceof Error ? error.message : "could not start"}`);
  }
}

// Parts waiting to be made (or taken long ago and never finished), in the
// order their videos were voiced.
async function openParts(admin: SupabaseClient, now: Date): Promise<{ part: LipsyncPartRow; lipsync: LipsyncRow }[]> {
  const { data: working, error } = await admin.from("presenter_lipsync").select(LIPSYNC_COLUMNS).eq("status", "working").order("created_at", { ascending: true }).limit(20);
  if (error || !working?.length) return [];
  const byId = new Map((working as LipsyncRow[]).map((r) => [r.id, r]));
  const { data: parts } = await admin.from("presenter_lipsync_parts").select(await partColumns(admin)).in("lipsync_id", [...byId.keys()]).in("status", ["waiting", "working"]);
  const order = [...byId.keys()];
  return ((parts ?? []) as unknown as LipsyncPartRow[])
    .filter((p) => partOpen(p, now, PART_STUCK_MINUTES, PART_MAX_TRIES))
    .sort((a, b) => order.indexOf(a.lipsync_id) - order.indexOf(b.lipsync_id) || a.part - b.part)
    .map((part) => ({ part, lipsync: byId.get(part.lipsync_id) as LipsyncRow }));
}

// How many parts wait, and how many workers the presenter workflow should start.
export async function lipsyncWaiting(admin: SupabaseClient, now: Date = new Date()): Promise<{ parts: number; workers: number }> {
  const parts = (await openParts(admin, now)).length;
  return { parts, workers: lipsyncWorkers(parts) };
}

// Parts waiting (or abandoned) and parts being made now, for the workflow
// that watches the graphics cards' runs; `openWork` is the waiting parts'
// work in circle frames (presenter-core's partWork).
export async function lipsyncProgress(admin: SupabaseClient, now: Date = new Date()): Promise<{ open: number; working: number; openWork: number }> {
  const { data: working, error } = await admin.from("presenter_lipsync").select("id").eq("status", "working").limit(20);
  if (error || !working?.length) return { open: 0, working: 0, openWork: 0 };
  const { data } = await admin.from("presenter_lipsync_parts").select(await partColumns(admin)).in("lipsync_id", working.map((r) => r.id)).in("status", ["waiting", "working"]);
  const parts = (data ?? []) as unknown as LipsyncPartRow[];
  const open = parts.filter((p) => partOpen(p, now, PART_STUCK_MINUTES, PART_MAX_TRIES));
  return {
    open: open.length,
    working: parts.filter((p) => p.status === "working" && !partAbandoned(p, now, PART_STUCK_MINUTES)).length,
    openWork: open.reduce((sum, p) => sum + partWork(p.kind, p.end_frame - p.start_frame), 0),
  };
}

// A graphics card's run ended (or was given up): the parts it still held are
// offered again at once, without counting the try (the part did not fail).
export async function releaseRunParts(admin: SupabaseClient, runId: string): Promise<number> {
  if (!(await partsHaveLeases(admin))) return 0;
  const { data } = await admin.from("presenter_lipsync_parts").select(`${PART_COLUMNS}, ${GPU_COLUMNS}`).eq("gpu_run_id", runId).eq("status", "working");
  let released = 0;
  for (const p of (data ?? []) as unknown as LipsyncPartRow[]) {
    const { data: changed } = await admin
      .from("presenter_lipsync_parts")
      .update({ status: "waiting", tries: Math.max(0, p.tries - 1), claimed_at: null, lease_until: null, gpu_run_id: null, provider: null, updated_at: new Date().toISOString() })
      .eq("lipsync_id", p.lipsync_id)
      .eq("part", p.part)
      .eq("status", "working")
      .eq("gpu_run_id", runId)
      .select("part")
      .maybeSingle();
    if (changed) released++;
  }
  return released;
}

// Who takes a part: a graphics card's run (with a lease), or GitHub's runners.
export type PartTaker = { provider: GpuProvider; runId: string };

// Claims the next part for a worker: marked as taken only if it is still as
// it was read, so two workers never take the same part. A graphics card's
// run (`taker`) holds it for GPU_LEASE_MINUTES; GitHub's runners as before.
export async function claimPart(
  admin: SupabaseClient,
  presenterOf: (brandId: string) => Promise<PresenterSettings>,
  now: Date = new Date(),
  taker: PartTaker | null = null,
): Promise<PresenterPartJob | null> {
  const leases = await partsHaveLeases(admin);
  if (taker && !leases) return null;
  const holder = leases
    ? taker
      ? { provider: taker.provider, gpu_run_id: taker.runId, lease_until: new Date(now.getTime() + GPU_LEASE_MINUTES * 60_000).toISOString() }
      : { provider: "github", gpu_run_id: null, lease_until: null }
    : {};
  for (const { part, lipsync } of await openParts(admin, now)) {
    let query = admin
      .from("presenter_lipsync_parts")
      .update({ status: "working", claimed_at: now.toISOString(), tries: part.tries + 1, error: null, updated_at: now.toISOString(), ...holder })
      .eq("lipsync_id", part.lipsync_id)
      .eq("part", part.part)
      .eq("status", part.status)
      .eq("tries", part.tries);
    query = part.claimed_at ? query.eq("claimed_at", part.claimed_at) : query.is("claimed_at", null);
    const { data: taken } = await query.select("part").maybeSingle();
    if (!taken) continue;

    // The look must still be there, with the files this part needs.
    const presenter = await presenterOf(lipsync.brand_id);
    const look = presenter.looks.find((l) => l.id === lipsync.look_id);
    const wideFull = lipsync.plan.wide && part.kind === "full";
    const hd = wideFull ? look?.wideHdAssetId : look?.hdAssetId;
    const data = wideFull ? look?.wideDataAssetId : look?.dataAssetId;
    if (!look || !hd || !data) {
      await failLipsync(admin, lipsync, "The look this video uses was removed or prepared again; the video is made without you.");
      continue;
    }
    const last = part.kind === "circle" && !(await laterPart(admin, part));
    const output = await prepareGeneratedUpload(admin, lipsync.brand_id, `presenter-part-${lipsync.id}-${part.part}.mp4`, "video/mp4");
    if (leases) {
      await admin
        .from("presenter_lipsync_parts")
        .update({ output_path: output.storage_path, output_target_id: output.storage_target_id ?? null })
        .eq("lipsync_id", part.lipsync_id)
        .eq("part", part.part)
        .eq("claimed_at", now.toISOString());
    }
    return {
      lipsyncId: lipsync.id,
      brandId: lipsync.brand_id,
      contentId: lipsync.content_id,
      part: part.part,
      kind: part.kind,
      fps: part.fps,
      start: part.start_frame,
      end: part.end_frame,
      last,
      wide: lipsync.plan.wide,
      seconds: lipsync.plan.seconds,
      circleSize: lipsync.plan.circle,
      lookId: look.id,
      hdAssetId: hd,
      dataAssetId: data,
      voiceAssetId: lipsync.voiceover_asset_id,
      output,
    };
  }
  return null;
}

async function laterPart(admin: SupabaseClient, part: LipsyncPartRow): Promise<boolean> {
  const { count } = await admin.from("presenter_lipsync_parts").select("part", { count: "exact", head: true }).eq("lipsync_id", part.lipsync_id).eq("kind", part.kind).gt("part", part.part);
  return (count ?? 0) > 0;
}

type Stored = { storage_path?: string; storage_target_id?: string | null; size?: number };
// `wait`: not tried at all, as a download was refused to keep today's
// allowance for the posts due; the part waits and the try is not counted.
export type PartReport = { lipsyncId: string; part: number; ok: boolean; file?: Stored | null; error?: string; retry?: boolean; wait?: boolean; frames?: number; minutes?: number };

// A worker reports a part. When it was the last one, the lip-sync is ready
// and the render worker is started to make the video; when a part cannot be
// made, the video is made without the presenter and the owner is told.
// `heldBy`: a graphics card's run, whose report counts only for a part it
// still holds (one handed to another worker meanwhile is not its to report).
export async function completePart(admin: SupabaseClient, report: PartReport, heldBy: string | null = null): Promise<{ ok: boolean; stale?: boolean; ready?: boolean; failed?: boolean }> {
  const { data: row } = await admin.from("presenter_lipsync").select(LIPSYNC_COLUMNS).eq("id", report.lipsyncId).maybeSingle();
  const lipsync = row as LipsyncRow | null;
  const { data: partRow } = await admin.from("presenter_lipsync_parts").select(await partColumns(admin)).eq("lipsync_id", report.lipsyncId).eq("part", report.part).maybeSingle();
  const part = partRow as unknown as LipsyncPartRow | null;
  // A graphics card's file counts only if it is the one the app gave it.
  const issued =
    heldBy === null ||
    Boolean(part?.output_path && report.file?.storage_path === part.output_path && (report.file?.storage_target_id ?? null) === (part.output_target_id ?? null));
  // Given up, or the part taken again by another worker meanwhile: not kept.
  if (!lipsync || !part || lipsync.status !== "working" || part.status !== "working" || (heldBy !== null && part.gpu_run_id !== heldBy)) {
    if (report.ok && report.file?.storage_path && issued) await removeFile(admin, lipsync?.brand_id ?? null, report.file);
    return { ok: true, stale: true };
  }
  if (report.ok && !issued) return { ok: false, stale: true };
  const now = new Date().toISOString();

  if (!report.ok && report.wait === true) {
    await admin.from("presenter_lipsync_parts").update({ status: "waiting", tries: Math.max(0, part.tries - 1), error: null, updated_at: now }).eq("lipsync_id", part.lipsync_id).eq("part", part.part);
    return { ok: true };
  }
  if (!report.ok || !report.file?.storage_path) {
    const reason = (report.error ?? "no reason was given").slice(0, 300);
    if (report.retry === true && part.tries < PART_MAX_TRIES) {
      await admin.from("presenter_lipsync_parts").update({ status: "waiting", error: reason, updated_at: now }).eq("lipsync_id", part.lipsync_id).eq("part", part.part);
      return { ok: true };
    }
    await admin.from("presenter_lipsync_parts").update({ status: "failed", error: reason, updated_at: now }).eq("lipsync_id", part.lipsync_id).eq("part", part.part);
    await failLipsync(admin, lipsync, `The lip-sync could not be made (${reason}); the video is made without you.`);
    return { ok: true, failed: true };
  }

  const assetId = await registerGeneratedAsset(admin, lipsync.brand_id, {
    storage_path: report.file.storage_path,
    storage_target_id: report.file.storage_target_id ?? null,
    name: `presenter-part-${lipsync.id}-${part.part}.mp4`,
    mime: "video/mp4",
    size: Number(report.file.size) > 0 ? Number(report.file.size) : 0,
  });
  await admin.from("media_assets").update({ tags: [PRESENTER_TAG, `lipsync:${lipsync.id}`], description: "Part of your lip-synced presenter for one video." }).eq("id", assetId);
  await admin.from("presenter_lipsync_parts").update({ status: "done", asset_id: assetId, error: null, updated_at: now }).eq("lipsync_id", part.lipsync_id).eq("part", part.part);

  const { count } = await admin.from("presenter_lipsync_parts").select("part", { count: "exact", head: true }).eq("lipsync_id", lipsync.id).neq("status", "done");
  if ((count ?? 0) > 0) return { ok: true };
  const { data: done } = await admin.from("presenter_lipsync").update({ status: "ready", updated_at: now }).eq("id", lipsync.id).eq("status", "working").select("id").maybeSingle();
  if (done) await startRender();
  return { ok: true, ready: true };
}

// Gives up a lip-sync: its parts are deleted, the owner is told, and the
// render worker makes the video without the presenter.
export async function failLipsync(admin: SupabaseClient, lipsync: LipsyncRow, message: string): Promise<void> {
  const { data: changed } = await admin.from("presenter_lipsync").update({ status: "failed", error: message.slice(0, 500), updated_at: new Date().toISOString() }).eq("id", lipsync.id).eq("status", "working").select("id").maybeSingle();
  if (!changed) return;
  await removeParts(admin, lipsync);
  await admin.from("notifications").insert({ brand_id: lipsync.brand_id, type: "video", title: "A video is made without you", body: message, link: `/content/${lipsync.content_id}` });
  await startRender();
}

// Lip-syncs that ran far too long (their parts failing without a report) are given up.
export async function giveUpStale(admin: SupabaseClient, now: Date = new Date()): Promise<number> {
  const { data, error } = await admin.from("presenter_lipsync").select(LIPSYNC_COLUMNS).eq("status", "working").order("created_at", { ascending: true }).limit(20);
  if (error) return 0;
  const rows = (data ?? []) as LipsyncRow[];
  if (rows.length === 0) return 0;
  // A part that used up its tries without an answer (its runner stopped each
  // time) is never taken again: its video goes ahead without the presenter.
  const { data: parts } = await admin.from("presenter_lipsync_parts").select(await partColumns(admin)).in("lipsync_id", rows.map((r) => r.id)).in("status", ["waiting", "working"]).gte("tries", PART_MAX_TRIES);
  const spent = new Set(
    ((parts ?? []) as unknown as LipsyncPartRow[]).filter((p) => p.status === "waiting" || partAbandoned(p, now, PART_STUCK_MINUTES)).map((p) => p.lipsync_id),
  );
  const tooOld = now.getTime() - LIPSYNC_GIVE_UP_HOURS * 3_600_000;
  let given = 0;
  for (const row of rows) {
    if (spent.has(row.id)) {
      await failLipsync(admin, row, `A part of the lip-sync could not be made after ${PART_MAX_TRIES} tries; the video is made without you.`);
      given++;
    } else if (Date.parse(row.created_at) < tooOld) {
      await failLipsync(admin, row, `The lip-sync was not finished within ${LIPSYNC_GIVE_UP_HOURS} hours; the video is made without you.`);
      given++;
    }
  }
  return given;
}

// The hourly safety net (/api/cron/dispatch): lip-sync parts, looks or
// photos are waiting and no presenter run is going (its start was missed, or GitHub was
// unreachable), so one is started.
export async function presenterSafetyNet(admin: SupabaseClient): Promise<{ parts: number; looks: number; started: boolean; reason?: string }> {
  await giveUpStale(admin).catch(() => 0);
  const { parts } = await lipsyncWaiting(admin);
  const looks = await looksWaiting(admin);
  if (parts + looks === 0) return { parts, looks, started: false };
  const { presenterRunHold, startPresenterWorker } = await import("@/lib/worker-dispatch");
  const hold = await presenterRunHold();
  if (hold) return { parts, looks, started: false, reason: hold };
  return { parts, looks, ...(await startPresenterWorker()) };
}

// How many jobs the looks and photos (for covers) waiting to be prepared
// would keep busy, over every brand: one per look, so several looks are
// prepared side by side, and one for a brand's photos (prepareJobs).
export async function looksWaiting(admin: SupabaseClient): Promise<number> {
  const { data: kits, error } = await admin.from("brand_kits").select("identity");
  if (error) return 0;
  return ((kits ?? []) as { identity?: unknown }[]).reduce((sum, k) => sum + prepareJobs(parseIdentity(k.identity).presenter), 0);
}

// Once the video is made, the parts are no longer needed.
export async function removeParts(admin: SupabaseClient, lipsync: Pick<LipsyncRow, "id" | "brand_id">): Promise<void> {
  const { data: parts } = await admin.from("presenter_lipsync_parts").select("asset_id").eq("lipsync_id", lipsync.id).not("asset_id", "is", null);
  const ids = ((parts ?? []) as { asset_id: string }[]).map((p) => p.asset_id);
  if (ids.length === 0) return;
  const { data: rows } = await admin.from("media_assets").select("id, storage_path, storage_target_id, external_id").in("id", ids).eq("brand_id", lipsync.brand_id);
  for (const row of (rows ?? []) as { id: string; storage_path: string; storage_target_id: string | null; external_id: string | null }[]) {
    try {
      await removeStored(admin, lipsync.brand_id, row);
      await admin.from("media_assets").delete().eq("id", row.id);
    } catch (error) {
      console.error(`lip-sync part ${row.id.slice(0, 8)}: ${error instanceof Error ? error.message : "not removed"}`);
    }
  }
  await admin.from("presenter_lipsync_parts").update({ asset_id: null }).eq("lipsync_id", lipsync.id);
}

async function removeFile(admin: SupabaseClient, brandId: string | null, file: Stored): Promise<void> {
  if (!brandId || !file.storage_path) return;
  try {
    await removeStored(admin, brandId, { storage_path: file.storage_path, storage_target_id: file.storage_target_id ?? null, external_id: null });
  } catch {
    // Left for the storage clean-up.
  }
}

async function startRender(): Promise<void> {
  try {
    const { startRenderWorker } = await import("@/lib/worker-dispatch");
    await startRenderWorker({ now: true });
  } catch (error) {
    console.error(`render after lip-sync: ${error instanceof Error ? error.message : "could not start"}`);
  }
}

// What the render worker needs to lay the finished lip-sync into the video.
export async function presenterForRender(admin: SupabaseClient, lipsync: LipsyncRow, presenter: PresenterSettings, accent: string): Promise<RenderPresenter | null> {
  if (lipsync.status !== "ready") return null;
  const { data } = await admin.from("presenter_lipsync_parts").select(PART_COLUMNS).eq("lipsync_id", lipsync.id).order("part", { ascending: true });
  const parts = (data ?? []) as LipsyncPartRow[];
  if (parts.length === 0 || parts.some((p) => p.status !== "done" || !p.asset_id)) return null;
  const frame = lipsync.plan.wide ? FRAME_SIZES.wide : FRAME_SIZES.vertical;
  const circle = circleLayout(frame, presenter.corner);
  // The circle was made at the size planned; a corner changed since only moves it.
  if (circle.d !== lipsync.plan.circle) return null;
  return {
    lipsyncId: lipsync.id,
    lookId: lipsync.look_id,
    hookSeconds: lipsync.plan.hook,
    circle,
    ring: accent,
    boardArea: presenterBoardArea(frame, presenter.corner),
    parts: parts.map((p) => ({ kind: p.kind, assetId: p.asset_id as string, fps: p.fps, start: p.start_frame, end: p.end_frame })),
  };
}
