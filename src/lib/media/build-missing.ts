import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AUTO_BUILD_ACTION, MAX_AUTO_BUILDS, planBuild, takesSlides, type BuildPlan } from "./build-missing-core";
import { FOOTAGE_ROLE } from "./footage-queue";
import { queueSlides } from "./slides-queue";

// Starts (or starts again) the video and slide images of every approved post
// that has none (or only one made before its words changed) and is not being
// built. Run by the worker every few minutes, so an approved post always
// reaches "Ready to schedule". Posts waiting for approval get nothing built:
// the video is made only once the script is approved.

type Row = {
  id: string;
  brand_id: string;
  title: string;
  status: string;
  format: string | null;
  script: string | null;
  render_status: string | null;
  render_error: string | null;
  voiceover_asset_id: string | null;
  video_asset_id: string | null;
  slides_status: string | null;
  slide_asset_ids: string[] | null;
};

export type MissingPost = { id: string; title: string; status: string; renderStatus: string | null; renderError: string | null; tries: number; plan: BuildPlan };

const BUILT_AFTER_APPROVAL = ["approved"];
const STALE_VIDEO = new Set(["none", "failed", ""]);

// The posts with nothing built, each with what would be started for it.
export async function postsMissingMedia(admin: SupabaseClient, opts: { brandId?: string; limit?: number } = {}): Promise<MissingPost[]> {
  let query = admin
    .from("content_items")
    .select("id, brand_id, title, status, format, script, render_status, render_error, voiceover_asset_id, video_asset_id, slides_status, slide_asset_ids")
    .in("status", BUILT_AFTER_APPROVAL)
    .order("proposed_date", { ascending: true, nullsFirst: false })
    .limit(300);
  if (opts.brandId) query = query.eq("brand_id", opts.brandId);
  const { data } = await query;
  const rows = ((data ?? []) as Row[]).filter((r) => !r.video_asset_id || STALE_VIDEO.has(String(r.render_status ?? "")) || ((r.slide_asset_ids ?? []).length === 0 && takesSlides(r.format)));
  if (rows.length === 0) return [];

  const ids = rows.map((r) => r.id);
  const since = new Date(Date.now() - 14 * 86_400_000).toISOString();
  const [{ data: footage }, { data: tries }, { data: writing }] = await Promise.all([
    admin.from("content_assets").select("content_id").in("content_id", ids).eq("role", FOOTAGE_ROLE),
    admin.from("audit_logs").select("entity_id").eq("action", AUTO_BUILD_ACTION).in("entity_id", ids).gte("created_at", since).limit(2000),
    // A post waiting to be (re)written gets its voice after the new words.
    admin.from("generation_jobs").select("content_id").in("content_id", ids).in("status", ["queued", "running", "waiting"]),
  ]);
  const fromFootage = new Set(((footage ?? []) as { content_id: string }[]).map((f) => f.content_id));
  const beingWritten = new Set(((writing ?? []) as { content_id: string }[]).map((w) => w.content_id));
  const count = new Map<string, number>();
  for (const t of (tries ?? []) as { entity_id: string }[]) count.set(t.entity_id, (count.get(t.entity_id) ?? 0) + 1);

  const out: MissingPost[] = [];
  for (const r of rows) {
    if (beingWritten.has(r.id)) continue;
    const n = count.get(r.id) ?? 0;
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
      n,
    );
    if (plan.video || plan.slides || plan.stuck) out.push({ id: r.id, title: r.title, status: r.status, renderStatus: r.render_status, renderError: r.render_error, tries: n, plan });
  }
  return out.slice(0, opts.limit ?? out.length);
}

// Starts what each post is missing. Returns how many posts were started.
export async function buildMissingMedia(admin: SupabaseClient, opts: { brandId?: string; limit?: number } = {}): Promise<{ started: number; stuck: number; titles: string[] }> {
  const posts = await postsMissingMedia(admin, { brandId: opts.brandId });
  const toStart = posts.filter((p) => p.plan.video || p.plan.slides).slice(0, opts.limit ?? 10);
  let started = 0;
  let needWorker = false;
  for (const p of toStart) {
    const { data: row } = await admin.from("content_items").select("brand_id, format").eq("id", p.id).maybeSingle();
    if (!row) continue;
    if (p.plan.video === "voice") {
      // The voiceover first; the worker then assembles the video by itself.
      const { generateVoiceover } = await import("./voiceover");
      const { data: brand } = await admin.from("brands").select("created_by").eq("id", row.brand_id).maybeSingle();
      await generateVoiceover(p.id, (brand as { created_by?: string } | null)?.created_by ?? "").catch(() => null);
    } else if (p.plan.video === "video") {
      await admin.from("content_items").update({ render_status: "voiced", render_error: null }).eq("id", p.id);
      needWorker = true;
    }
    if (p.plan.slides) await queueSlides(admin, p.id, row.format as string | null);
    await admin.from("audit_logs").insert({ brand_id: row.brand_id, actor_type: "system", action: AUTO_BUILD_ACTION, entity_type: "content_item", entity_id: p.id, details: { video: p.plan.video, slides: p.plan.slides, after: p.renderError?.slice(0, 200) ?? null, try: p.tries + 1, of: MAX_AUTO_BUILDS } });
    started += 1;
  }
  if (needWorker) {
    const { startRenderWorker } = await import("@/lib/worker-dispatch");
    await startRenderWorker().catch(() => null);
  }
  return { started, stuck: posts.filter((p) => !p.plan.video && !p.plan.slides).length, titles: toStart.map((p) => p.title) };
}
