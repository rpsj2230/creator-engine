import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";

// The worker cut a video's Instagram Story parts (story-claim): recorded in order.
export async function POST(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  const body = (await request.json().catch(() => null)) as { contentId?: string; story?: { storage_path?: string; storage_target_id?: string | null; size?: number; seconds?: number }[]; teaser?: { storage_path?: string; storage_target_id?: string | null; size?: number; seconds?: number } } | null;
  if (!body?.contentId || !/^[0-9a-f-]{36}$/i.test(body.contentId)) return NextResponse.json({ error: "contentId required" }, { status: 400 });
  const admin = createAdminClient();
  const { data: item } = await admin.from("content_items").select("brand_id, title").eq("id", body.contentId).maybeSingle();
  if (!item) return NextResponse.json({ error: "Post not found" }, { status: 404 });
  const { recordStoryParts, recordTeaser } = await import("@/lib/media/story-parts-server");
  // A long video's teaser, or a video's Story parts.
  if (body.teaser) return NextResponse.json({ ok: Boolean(await recordTeaser(admin, item.brand_id as string, body.contentId, String(item.title ?? ""), body.teaser)) });
  const count = await recordStoryParts(admin, item.brand_id as string, body.contentId, String(item.title ?? ""), body.story);
  return NextResponse.json({ ok: true, parts: count });
}
