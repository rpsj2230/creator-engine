import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { endGpuRun, gpuPlan, gpuRun, gpuWorker, startGpuRun } from "@/lib/media/presenter-gpu";
import { GPU_PROVIDERS, isGpuProvider, runOverReason } from "@/lib/media/presenter-gpu-core";
import { LIPSYNC_WORKERS } from "@/lib/media/presenter-core";
import { giveUpStale, lipsyncProgress, looksWaiting } from "@/lib/media/presenter-lipsync";

export const maxDuration = 30;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The presenter workflow's graphics-card step (scripts/presenter/gpu_chain.py)
// asks here, with the app's secret:
//
//   plan   {have: ["kaggle", …]}  which providers to try now, in order
//   start  {provider}            a new run and its short-lived worker key
//   status {runId}               the run, and the parts still to make
//   end    {runId, ok, error}    the run is over; its parts are offered again
//
// A provider's worker may only end its own run, with its own key.
export async function POST(request: NextRequest) {
  const cron = cronAuthorized(request);
  const gpu = cron ? null : gpuWorker(request);
  if (!cron && !gpu) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  let body: { action?: string; have?: unknown; provider?: unknown; runId?: unknown; ok?: unknown; error?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const admin = createAdminClient();
  const runId = typeof body.runId === "string" && UUID.test(body.runId) ? body.runId : null;

  if (body.action === "end") {
    if (!runId || (gpu && gpu.runId !== runId)) return NextResponse.json({ error: "Not this run" }, { status: 400 });
    const error = typeof body.error === "string" ? body.error : null;
    return NextResponse.json(await endGpuRun(admin, runId, body.ok === true, error));
  }
  if (!cron) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  if (body.action === "plan") {
    const have = Array.isArray(body.have) ? body.have.filter(isGpuProvider) : [];
    await giveUpStale(admin).catch(() => 0);
    const plan = await gpuPlan(admin, have);
    const progress = await lipsyncProgress(admin);
    return NextResponse.json({ ...plan, providers: GPU_PROVIDERS, ...progress });
  }

  if (body.action === "start") {
    if (!isGpuProvider(body.provider)) return NextResponse.json({ error: "Unknown provider" }, { status: 400 });
    const plan = await gpuPlan(admin, [body.provider]);
    if (!plan.order.includes(body.provider)) {
      const reason = plan.ready ? (plan.skipped.find((s) => s.provider === body.provider)?.reason ?? "not now") : "migration 0041 has not been run";
      return NextResponse.json({ error: `${body.provider} is not tried now: ${reason}` }, { status: 409 });
    }
    return NextResponse.json(await startGpuRun(admin, body.provider));
  }

  if (body.action === "status") {
    const run = runId ? await gpuRun(admin, runId) : null;
    const progress = await lipsyncProgress(admin);
    const looks = await looksWaiting(admin);
    return NextResponse.json({
      run,
      over: run ? runOverReason(run) : null,
      ...progress,
      looks,
      // GitHub's runners for what is left once the graphics cards stop.
      cpuWorkers: Math.min(LIPSYNC_WORKERS, progress.open + progress.working + looks),
    });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
