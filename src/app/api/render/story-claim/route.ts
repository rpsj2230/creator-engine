import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import type { StoryJob } from "@/lib/media/render-job";

// Hands the video worker one video, already made, that goes to Instagram
// within two days and is longer than a Story takes but has no Story parts
// yet, or a long video without its Instagram teaser (both made before
// videos carried them). Each video is tried at most
// once in 12 hours, and only videos going out soon, so the storage's daily
// download allowance is spared.
const TRIED_ACTION = "content.story_cut_tried";

export async function POST(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ empty: true, error: "SUPABASE_SECRET_KEY is not set" });
  const admin = createAdminClient();
  const soon = new Date(Date.now() + 48 * 3_600_000).toISOString();
  // Instagram (Story parts and teasers) and Facebook (a long video's teaser).
  const { data: jobs } = await admin.from("publish_jobs").select("content_id, platform, scheduled_at").in("platform", ["instagram", "facebook"]).eq("status", "queued").lte("scheduled_at", soon).order("scheduled_at", { ascending: true }).limit(60);
  const jobRows = (jobs ?? []) as { content_id: string; platform: string }[];
  const ids = [...new Set(jobRows.map((j) => j.content_id))];
  const toInstagram = new Set(jobRows.filter((j) => j.platform === "instagram").map((j) => j.content_id));
  if (ids.length === 0) return NextResponse.json({ empty: true });
  const { data: posts } = await admin.from("content_items").select("id, brand_id, format, render_status, video_asset_id, voice_seconds, scene_plan").in("id", ids);
  const { STORY_MAX_PARTS, STORY_WHOLE_SECONDS, storyOf } = await import("@/lib/media/story-cuts");
  const { teaserOf } = await import("@/lib/media/teaser");
  const since = new Date(Date.now() - 12 * 3_600_000).toISOString();
  type Row = { id: string; brand_id: string; format: string; render_status: string | null; video_asset_id: string | null; voice_seconds: number | null; scene_plan: unknown };
  const byId = new Map(((posts ?? []) as Row[]).map((p) => [p.id, p]));
  for (const id of ids) {
    const post = byId.get(id);
    if (!post || post.render_status !== "ready" || !post.video_asset_id) continue;
    const long = post.format === "long_video";
    // A long video needs its teaser; another video longer than a Story, its parts.
    if (!long && (!toInstagram.has(post.id) || !(Number(post.voice_seconds) > STORY_WHOLE_SECONDS))) continue;
    const { count: made } = await admin.from("media_assets").select("id", { count: "exact", head: true }).eq("brand_id", post.brand_id).contains("tags", [long ? teaserOf(post.id) : storyOf(post.id)]);
    if ((made ?? 0) > 0) continue;
    const { count: tried } = await admin.from("audit_logs").select("id", { count: "exact", head: true }).eq("action", TRIED_ACTION).eq("entity_id", post.id).gte("created_at", since);
    if ((tried ?? 0) > 0) continue;
    // Catch-up work waits when today's free downloads are needed by today's
    // scheduled posts (a teaser reads about a fifth of the long video).
    const { checkRead } = await import("@/lib/storage/read-budget");
    const { data: sized } = await admin.from("media_assets").select("size_bytes").eq("id", post.video_asset_id).maybeSingle();
    const size = Number((sized as { size_bytes?: number | null } | null)?.size_bytes ?? 0);
    if (!(await checkRead(post.video_asset_id, "background", long && size > 0 ? size * 0.2 : undefined)).ok) continue;
    await admin.from("audit_logs").insert({ brand_id: post.brand_id, actor_type: "system", action: TRIED_ACTION, entity_type: "content_item", entity_id: post.id, details: { video: post.video_asset_id } });
    // Where each scene ends in the video: the scene lengths added up.
    const plan = (Array.isArray(post.scene_plan) ? post.scene_plan : []) as { seconds?: unknown }[];
    const boundaries: number[] = [];
    let at = 0;
    for (const scene of plan) {
      at += Math.max(1, Math.round((Number(scene.seconds) > 0 ? Number(scene.seconds) : 3) * 10) / 10);
      boundaries.push(Math.round(at * 100) / 100);
    }
    const { prepareGeneratedUpload } = await import("@/lib/storage");
    if (long) {
      const [{ data: kit }, { data: titled }] = await Promise.all([
        admin.from("brand_kits").select("accent_color").eq("brand_id", post.brand_id).maybeSingle(),
        admin.from("content_items").select("title").eq("id", post.id).maybeSingle(),
      ]);
      const teaserJob: StoryJob = {
        contentId: post.id,
        videoAssetId: post.video_asset_id,
        boundaries,
        outputs: [],
        teaser: { title: String((titled as { title?: string } | null)?.title ?? "").slice(0, 90), accent: (kit as { accent_color?: string } | null)?.accent_color ?? "#38bdf8", output: await prepareGeneratedUpload(admin, post.brand_id, `teaser-${post.id}.mp4`, "video/mp4") },
      };
      return NextResponse.json({ storyJob: teaserJob });
    }
    const outputs = [];
    for (let n = 1; n <= STORY_MAX_PARTS; n++) outputs.push(await prepareGeneratedUpload(admin, post.brand_id, `story-${post.id}-${n}.mp4`, "video/mp4"));
    const storyJob: StoryJob = { contentId: post.id, videoAssetId: post.video_asset_id, boundaries, outputs };
    return NextResponse.json({ storyJob });
  }
  return NextResponse.json({ empty: true });
}
