import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { coverOf } from "@/lib/media/system-media";

// What a list shows when a post is opened in place: its words, and its video
// or slide images (served through /api/media, so the files stay private).
// Read with the signed-in member's own access: row-level security decides
// which posts they may see.

export type PostPreviewData = {
  id: string;
  title: string;
  format: string;
  status: string;
  hook: string | null;
  script: string | null;
  caption: string | null;
  hashtags: string[];
  summary: string | null;
  videoId: string | null;
  coverId: string | null;
  voiceId: string | null;
  slideIds: string[];
  renderStatus: string | null;
  slidesStatus: string | null;
};

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const supabase = await createClient();
  const { data: item } = await supabase
    .from("content_items")
    .select("id, brand_id, title, format, status, hook, script, caption, hashtags, quality_summary, video_asset_id, voiceover_asset_id, slide_asset_ids, render_status, slides_status")
    .eq("id", id)
    .maybeSingle();
  if (!item) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const row = item as Record<string, unknown>;
  let coverId: string | null = null;
  if (row.video_asset_id) {
    const { data: cover } = await supabase.from("media_assets").select("id").eq("brand_id", row.brand_id as string).contains("tags", [coverOf(id)]).order("created_at", { ascending: false }).limit(1);
    coverId = (cover?.[0]?.id as string | undefined) ?? null;
  }
  const preview: PostPreviewData = {
    id,
    title: String(row.title ?? ""),
    format: String(row.format ?? ""),
    status: String(row.status ?? ""),
    hook: (row.hook as string | null) ?? null,
    script: (row.script as string | null) ?? null,
    caption: (row.caption as string | null) ?? null,
    hashtags: Array.isArray(row.hashtags) ? (row.hashtags as string[]) : [],
    summary: (row.quality_summary as string | null) ?? null,
    videoId: (row.video_asset_id as string | null) ?? null,
    coverId,
    voiceId: (row.voiceover_asset_id as string | null) ?? null,
    slideIds: Array.isArray(row.slide_asset_ids) ? (row.slide_asset_ids as string[]) : [],
    renderStatus: (row.render_status as string | null) ?? null,
    slidesStatus: (row.slides_status as string | null) ?? null,
  };
  return NextResponse.json(preview, { headers: { "Cache-Control": "private, no-store" } });
}
