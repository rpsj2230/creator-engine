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
  // The light copy to play in the app (about 3 MB), when the video has one.
  previewId?: string | null;
  voiceId: string | null;
  slideIds: string[];
  renderStatus: string | null;
  slidesStatus: string | null;
  // The picture plan: the search phrases its scenes use (from ChatGPT, or
  // the owner's own), and the owner's photos and clips attached to it.
  phrases: string[];
  phrasesBy: string | null;
  ownMedia: { id: string; title: string; kind: string }[];
  // What to check before approving (from ChatGPT, with the script).
  checks: { claim: string; verify: string }[];
  // Why the video cannot be played in the app right now (today's free
  // downloads are kept for the scheduled posts), when that is so.
  paused?: string | null;
  // A new video is being made; the one shown is the previous version.
  remaking?: boolean;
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
  let previewId: string | null = null;
  if (row.video_asset_id) {
    const { previewOf } = await import("@/lib/media/system-media");
    const [{ data: cover }, { data: light }] = await Promise.all([
      supabase.from("media_assets").select("id").eq("brand_id", row.brand_id as string).contains("tags", [coverOf(id)]).order("created_at", { ascending: false }).limit(1),
      supabase.from("media_assets").select("id").eq("brand_id", row.brand_id as string).contains("tags", [previewOf(id)]).order("created_at", { ascending: false }).limit(1),
    ]);
    coverId = (cover?.[0]?.id as string | undefined) ?? null;
    previewId = (light?.[0]?.id as string | undefined) ?? null;
  }
  // A video whose file record is gone cannot be played: shown as not made yet.
  let videoId = (row.video_asset_id as string | null) ?? null;
  let paused: string | null = null;
  if (videoId) {
    const watch = previewId ?? videoId;
    const { data: asset } = await supabase.from("media_assets").select("id").eq("id", watch).maybeSingle();
    if (!asset) {
      videoId = null;
      previewId = null;
    } else {
      const { checkRead } = await import("@/lib/storage/read-budget");
      const decision = await checkRead(watch, "preview").catch(() => ({ ok: true as const }));
      if (!decision.ok) paused = `Playing it here is paused to keep today's free downloads for your scheduled posts (${decision.reason}). It plays again after 5:30 am India time; the post itself is not affected.`;
    }
  }
  const { VISUAL_PHRASES_ACTION, CLAIMS_ACTION } = await import("@/lib/content/batch-core");
  const [phraseR, checksR, mediaR] = await Promise.all([
    supabase.from("audit_logs").select("details").eq("action", VISUAL_PHRASES_ACTION).eq("entity_id", id).order("id", { ascending: false }).limit(1),
    supabase.from("audit_logs").select("details").eq("action", CLAIMS_ACTION).eq("entity_id", id).order("id", { ascending: false }).limit(1),
    supabase.from("content_assets").select("sort_order, media_assets(id, title, kind)").eq("content_id", id).order("sort_order"),
  ]);
  const phraseDetails = (phraseR.data?.[0] as { details?: { phrases?: unknown; by?: unknown } } | undefined)?.details;
  const checkList = (checksR.data?.[0] as { details?: { checks?: unknown } } | undefined)?.details?.checks;
  type MediaRow = { media_assets: { id: string; title: string | null; kind: string } | { id: string; title: string | null; kind: string }[] | null };
  const ownMedia = ((mediaR.data ?? []) as MediaRow[])
    .map((r) => (Array.isArray(r.media_assets) ? r.media_assets[0] : r.media_assets))
    .filter((m): m is { id: string; title: string | null; kind: string } => Boolean(m) && (m!.kind === "image" || m!.kind === "video"))
    .map((m) => ({ id: m.id, title: m.title ?? "Untitled", kind: m.kind }));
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
    videoId,
    coverId,
    previewId,
    voiceId: (row.voiceover_asset_id as string | null) ?? null,
    slideIds: Array.isArray(row.slide_asset_ids) ? (row.slide_asset_ids as string[]) : [],
    renderStatus: (row.render_status as string | null) ?? null,
    slidesStatus: (row.slides_status as string | null) ?? null,
    phrases: Array.isArray(phraseDetails?.phrases) ? (phraseDetails!.phrases as unknown[]).filter((p): p is string => typeof p === "string") : [],
    phrasesBy: typeof phraseDetails?.by === "string" ? phraseDetails.by : null,
    ownMedia,
    paused,
    remaking: Boolean(videoId) && ["voicing", "voiced", "rendering"].includes(String(row.render_status ?? "")),
    checks: Array.isArray(checkList) ? (checkList as { claim?: unknown; verify?: unknown }[]).filter((c) => typeof c?.claim === "string").map((c) => ({ claim: String(c.claim), verify: typeof c.verify === "string" ? c.verify : "" })) : [],
  };
  return NextResponse.json(preview, { headers: { "Cache-Control": "private, no-store" } });
}
