import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { bearerToken, gpuOrder, isGpuProvider, mintWorkerKey, readWorkerKey, type GpuPlan, type GpuProvider, type GpuRun, type WorkerKey } from "./presenter-gpu-core";
import { loadPresenter } from "./presenter";
import { partsHaveLeases, releaseRunParts } from "./presenter-lipsync";

// Graphics cards for the presenter's lip-sync (migration 0041): the runs on
// each provider, the worker key, and what a provider's worker may read.
// The rules are in presenter-gpu-core.ts.

const RUN_COLUMNS = "id, provider, status, started_at, seen_at, ended_at, parts, error";

// The provider's worker, from its key (never the app's secret).
export function gpuWorker(request: Request, now: Date = new Date()): WorkerKey | null {
  return readWorkerKey(process.env.CRON_SECRET, bearerToken(request.headers.get("authorization")), now);
}

export async function recentRuns(admin: SupabaseClient, now: Date = new Date()): Promise<GpuRun[]> {
  const since = new Date(now.getTime() - 31 * 24 * 3_600_000).toISOString();
  const { data, error } = await admin.from("presenter_gpu_runs").select(RUN_COLUMNS).gte("started_at", since).order("started_at", { ascending: false }).limit(500);
  if (error) return [];
  return ((data ?? []) as GpuRun[]).filter((r) => isGpuProvider(r.provider));
}

export async function gpuRun(admin: SupabaseClient, runId: string): Promise<GpuRun | null> {
  const { data, error } = await admin.from("presenter_gpu_runs").select(RUN_COLUMNS).eq("id", runId).maybeSingle();
  if (error) return null;
  return (data as GpuRun | null) ?? null;
}

// Which providers to try now. Without migration 0041, none.
export async function gpuPlan(admin: SupabaseClient, have: readonly string[], now: Date = new Date()): Promise<GpuPlan & { ready: boolean }> {
  if (!(await partsHaveLeases(admin))) return { order: [], active: null, running: [], skipped: [], ready: false };
  return { ...gpuOrder(have, await recentRuns(admin, now), now), ready: true };
}

// Starts a run on a provider: its row and its worker key.
export async function startGpuRun(admin: SupabaseClient, provider: GpuProvider, now: Date = new Date()): Promise<{ runId: string; key: string; expiresAt: string }> {
  const secret = process.env.CRON_SECRET ?? "";
  const { data, error } = await admin.from("presenter_gpu_runs").insert({ provider, started_at: now.toISOString() }).select("id").maybeSingle();
  if (error || !data) throw new Error(`Could not start a run on ${provider}: ${error?.message ?? "no row"}`);
  const key = mintWorkerKey(secret, provider, data.id as string, now);
  const expiresAt = readWorkerKey(secret, key, now)?.expiresAt.toISOString() ?? now.toISOString();
  return { runId: data.id as string, key, expiresAt };
}

// The run took or reported a part: it is alive (and counts a part made).
export async function touchGpuRun(admin: SupabaseClient, runId: string, made = false): Promise<void> {
  const now = new Date().toISOString();
  const run = await gpuRun(admin, runId);
  if (!run || run.ended_at) return;
  await admin
    .from("presenter_gpu_runs")
    .update({ seen_at: now, status: "working", ...(made ? { parts: (run.parts ?? 0) + 1 } : {}) })
    .eq("id", runId)
    .is("ended_at", null);
}

// Ends a run (its worker finished, or the workflow gave it up): the parts it
// still held are offered again at once.
export async function endGpuRun(admin: SupabaseClient, runId: string, ok: boolean, error?: string | null): Promise<{ ended: boolean; released: number }> {
  const now = new Date().toISOString();
  const { data } = await admin
    .from("presenter_gpu_runs")
    .update({ status: ok ? "finished" : "failed", ended_at: now, error: ok ? null : (error ?? "it stopped").slice(0, 300) })
    .eq("id", runId)
    .is("ended_at", null)
    .select("id")
    .maybeSingle();
  const released = await releaseRunParts(admin, runId);
  return { ended: Boolean(data), released };
}

// The files a run's worker may download: the voice and the look's files of
// the lip-syncs whose parts it holds now, nothing else.
export async function gpuMayRead(admin: SupabaseClient, runId: string, assetId: string): Promise<boolean> {
  const { data: parts } = await admin.from("presenter_lipsync_parts").select("lipsync_id").eq("gpu_run_id", runId).eq("status", "working");
  const ids = [...new Set(((parts ?? []) as { lipsync_id: string }[]).map((p) => p.lipsync_id))];
  if (ids.length === 0) return false;
  const { data: rows } = await admin.from("presenter_lipsync").select("brand_id, voiceover_asset_id, look_id").in("id", ids).eq("status", "working");
  for (const row of (rows ?? []) as { brand_id: string; voiceover_asset_id: string; look_id: string }[]) {
    if (row.voiceover_asset_id === assetId) return true;
    const look = (await loadPresenter(admin, row.brand_id)).looks.find((l) => l.id === row.look_id);
    if (look && [look.hdAssetId, look.dataAssetId, look.wideHdAssetId, look.wideDataAssetId].includes(assetId)) return true;
  }
  return false;
}
