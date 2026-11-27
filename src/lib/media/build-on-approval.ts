import "server-only";
import { after } from "next/server";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { planBuild } from "./build-missing-core";
import { FOOTAGE_ROLE } from "./footage-queue";
import { queueSlides } from "./slides-queue";

// A post's voiceover, video and slide images are made once its script is
// approved (step 1 of 2), never before: nothing is built for a script that
// is rejected or rewritten. The finished post then appears under Ready to
// schedule (step 2 of 2), where the owner watches it and schedules it.
//
// Called by every Approve button. Each post is marked as being made at once,
// so an automatic schedule on approval accepts it (it waits for the video);
// the recording itself runs after the answer is sent. The worker's regular
// check (build-missing) starts anything that was not started here.
export async function startBuildOnApproval(ids: string[]): Promise<number> {
  if (ids.length === 0 || !adminConfigured()) return 0;
  const admin = createAdminClient();
  const { data } = await admin
    .from("content_items")
    .select("id, brand_id, status, format, script, render_status, voiceover_asset_id, video_asset_id, slides_status, slide_asset_ids")
    .in("id", ids.slice(0, 100))
    .eq("status", "approved");
  const rows = (data ?? []) as { id: string; brand_id: string; format: string | null; script: string | null; render_status: string | null; voiceover_asset_id: string | null; video_asset_id: string | null; slides_status: string | null; slide_asset_ids: string[] | null }[];
  if (rows.length === 0) return 0;
  const { data: footage } = await admin.from("content_assets").select("content_id").in("content_id", rows.map((r) => r.id)).eq("role", FOOTAGE_ROLE);
  const fromFootage = new Set(((footage ?? []) as { content_id: string }[]).map((f) => f.content_id));

  let started = 0;
  let render = false;
  const voice: { id: string; brandId: string }[] = [];
  for (const r of rows) {
    const plan = planBuild(
      {
        format: r.format,
        renderStatus: r.render_status,
        hasScript: (r.script ?? "").trim().length >= 20,
        hasVoice: Boolean(r.voiceover_asset_id),
        hasVideo: Boolean(r.video_asset_id),
        footage: fromFootage.has(r.id),
        slidesStatus: r.slides_status,
        slideCount: (r.slide_asset_ids ?? []).length,
      },
      0,
    );
    if (plan.video === "voice") {
      await admin.from("content_items").update({ render_status: "voicing", render_error: null }).eq("id", r.id);
      voice.push({ id: r.id, brandId: r.brand_id });
    } else if (plan.video === "video") {
      await admin.from("content_items").update({ render_status: "voiced", render_error: null }).eq("id", r.id);
      render = true;
    }
    if (plan.slides) await queueSlides(admin, r.id, r.format);
    if (plan.video || plan.slides) started += 1;
  }
  // Video posts with "Also make carousel slides": their slides are drawn now too.
  const { isVideoFormat } = await import("./extra-slides-core");
  const videoIds = rows.filter((r) => isVideoFormat(r.format) && (r.script ?? "").trim().length >= 20 && r.slides_status !== "pending" && r.slides_status !== "rendering").map((r) => r.id);
  if (videoIds.length > 0) {
    const { readExtraSlides, queueExtraSlides } = await import("./extra-slides");
    const extra = await readExtraSlides(admin, videoIds);
    for (const id of videoIds) if (extra.get(id)?.on) await queueExtraSlides(admin, id);
  }

  after(async () => {
    try {
      for (const v of voice) {
        const { data: brand } = await admin.from("brands").select("created_by").eq("id", v.brandId).maybeSingle();
        const { generateVoiceover } = await import("./voiceover");
        await generateVoiceover(v.id, (brand as { created_by?: string } | null)?.created_by ?? "").catch(() => null);
      }
      if (render) {
        const { startRenderWorker } = await import("@/lib/worker-dispatch");
        await startRenderWorker().catch(() => null);
      }
    } catch (error) {
      console.error(`build on approval: ${error instanceof Error ? error.message : "failed"}`);
    }
  });
  return started;
}
