import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { parseIdentity } from "@/lib/brand-kit/identity";
import { prepareGeneratedUpload } from "@/lib/storage";
import { LOOK_MAX_TRIES, nextLookToPrepare, withLookChange } from "@/lib/media/presenter-core";
import { loadPresenter, updatePresenter } from "@/lib/media/presenter";
import { claimPart } from "@/lib/media/presenter-lipsync";
import { gpuRun, gpuWorker, touchGpuRun } from "@/lib/media/presenter-gpu";
import type { PresenterLookJob } from "@/lib/media/render-job";

export const maxDuration = 60;

// The presenter workflow's jobs ask here for their next piece of work: first
// a part of a video's lip-sync (videos wait for them), then one of the owner's
// looks (an uploaded clip of them) to prepare. For a look, the worker
// sharpens it (9:16 and a 16:9 close-up), finds the face in every frame, cuts
// the owner out of one frame for covers, uploads the files and reports to
// presenter-complete; for a part, it reports to presenter-part-complete.
//
// A graphics card's worker (Modal, Kaggle, Colab) asks with its own short-
// lived key instead of the app's secret, and takes lip-sync parts only, held
// for a lease (presenter-gpu-core.ts). Once its run is ended, it is told to
// stop.
export async function POST(request: NextRequest) {
  const cron = cronAuthorized(request);
  const gpu = cron ? null : gpuWorker(request);
  if (!cron && !gpu) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  const admin = createAdminClient();
  if (gpu) {
    const run = await gpuRun(admin, gpu.runId);
    if (!run || run.ended_at || run.status === "finished" || run.status === "failed") return NextResponse.json({ empty: true, stop: true });
    try {
      const partJob = await claimPart(admin, (brandId) => loadPresenter(admin, brandId), new Date(), { provider: gpu.provider, runId: gpu.runId });
      await touchGpuRun(admin, gpu.runId);
      return NextResponse.json(partJob ? { partJob } : { empty: true });
    } catch (error) {
      console.error(`lip-sync part (${gpu.provider}): ${error instanceof Error ? error.message : "could not be claimed"}`);
      return NextResponse.json({ error: "The part could not be claimed." }, { status: 200 });
    }
  }
  // ?looks=0: a worker near the end of its time takes only lip-sync parts.
  const looksToo = request.nextUrl.searchParams.get("looks") !== "0";

  try {
    const partJob = await claimPart(admin, (brandId) => loadPresenter(admin, brandId));
    if (partJob) return NextResponse.json({ partJob });
  } catch (error) {
    console.error(`lip-sync part: ${error instanceof Error ? error.message : "could not be claimed"}`);
  }
  if (!looksToo) return NextResponse.json({ empty: true });

  const { data: kits } = await admin.from("brand_kits").select("brand_id, identity");
  for (const kit of (kits ?? []) as { brand_id: string; identity?: unknown }[]) {
    const look = nextLookToPrepare(parseIdentity(kit.identity).presenter);
    if (!look) continue;

    // Claimed only if it is still waiting (or still stuck) when saved, so two
    // workers never take the same look.
    let claimed = false;
    const now = new Date();
    await updatePresenter(admin, kit.brand_id, (p) => {
      claimed = nextLookToPrepare(p, now)?.id === look.id;
      return claimed ? withLookChange(p, look.id, { status: "preparing", claimedAt: now.toISOString(), tries: look.tries + 1, error: null }) : p;
    });
    if (!claimed) continue;

    // The clip must still be there and be a video of this brand.
    const { data: source } = await admin.from("media_assets").select("id, kind").eq("id", look.id).eq("brand_id", kit.brand_id).maybeSingle();
    if (!source || source.kind !== "video") {
      await updatePresenter(admin, kit.brand_id, (p) => withLookChange(p, look.id, { status: "failed", tries: LOOK_MAX_TRIES, error: "The clip is no longer in the Media library." }));
      continue;
    }

    try {
      const job: PresenterLookJob = {
        brandId: kit.brand_id,
        lookId: look.id,
        sourceAssetId: look.id,
        blur: look.blur,
        hdOutput: await prepareGeneratedUpload(admin, kit.brand_id, `presenter-look-${look.id}.mp4`, "video/mp4"),
        dataOutput: await prepareGeneratedUpload(admin, kit.brand_id, `presenter-face-${look.id}.npz`, "application/octet-stream"),
        wideHdOutput: await prepareGeneratedUpload(admin, kit.brand_id, `presenter-look-wide-${look.id}.mp4`, "video/mp4"),
        wideDataOutput: await prepareGeneratedUpload(admin, kit.brand_id, `presenter-face-wide-${look.id}.npz`, "application/octet-stream"),
        cutoutOutput: await prepareGeneratedUpload(admin, kit.brand_id, `presenter-cutout-${look.id}.png`, "image/png"),
      };
      return NextResponse.json({ lookJob: job });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not prepare the upload destination.";
      await updatePresenter(admin, kit.brand_id, (p) => withLookChange(p, look.id, { status: "waiting", error: message.slice(0, 300) }));
      return NextResponse.json({ error: message }, { status: 200 });
    }
  }
  return NextResponse.json({ empty: true });
}
