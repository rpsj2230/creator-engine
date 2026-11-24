import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { VIDEO_TAG } from "@/lib/media/system-media";
import { registerGeneratedAsset } from "@/lib/storage";

export const maxDuration = 60;

type CompleteBody = {
  contentId?: string;
  ok?: boolean;
  storage_path?: string;
  storage_target_id?: string | null;
  external_id?: string | null;
  size?: number;
  error?: string;
};

// The worker reports the outcome of a render here. On success it registers the
// uploaded MP4 as a media asset and marks the post's video ready for review; on
// failure it records the error so the owner can retry.
export async function POST(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });

  let body: CompleteBody;
  try {
    body = (await request.json()) as CompleteBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!body.contentId) return NextResponse.json({ error: "Missing contentId" }, { status: 400 });

  const admin = createAdminClient();
  const { data: item } = await admin.from("content_items").select("id, brand_id, title").eq("id", body.contentId).maybeSingle();
  if (!item) return NextResponse.json({ error: "Content not found" }, { status: 404 });

  if (!body.ok) {
    await admin
      .from("content_items")
      .update({ render_status: "failed", render_error: (body.error ?? "Render failed").slice(0, 500) })
      .eq("id", body.contentId);
    return NextResponse.json({ ok: true });
  }

  if (!body.storage_path) return NextResponse.json({ error: "Missing storage_path" }, { status: 400 });

  let assetId: string;
  try {
    assetId = await registerGeneratedAsset(admin, item.brand_id, {
      storage_path: body.storage_path,
      storage_target_id: body.storage_target_id ?? null,
      external_id: body.external_id ?? null,
      name: `video-${body.contentId}.mp4`,
      mime: "video/mp4",
      size: Number(body.size) > 0 ? Number(body.size) : 0,
      uploadedBy: null,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not record the video.";
    await admin.from("content_items").update({ render_status: "failed", render_error: message.slice(0, 500) }).eq("id", body.contentId);
    return NextResponse.json({ error: message }, { status: 200 });
  }

  // Mark it as the system's own work, so it is never offered as a clip for
  // another post or asked for a description.
  await admin.from("media_assets").update({ tags: [VIDEO_TAG], description: `The finished video for “${String(item.title).slice(0, 150)}”.` }).eq("id", assetId);

  await admin
    .from("content_items")
    .update({ video_asset_id: assetId, render_status: "ready", render_error: null })
    .eq("id", body.contentId);
  await admin.from("notifications").insert({
    brand_id: item.brand_id,
    type: "video",
    title: "Video ready to review",
    body: `"${item.title}" is assembled with captions, watermark and voiceover. Review and approve.`,
    link: `/content/${body.contentId}`,
  });
  return NextResponse.json({ ok: true, assetId });
}
