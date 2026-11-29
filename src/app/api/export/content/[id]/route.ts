import { parseIdentity, withBrandHashtags, withSignOff } from "@/lib/brand-kit/identity";
import { NextResponse, type NextRequest } from "next/server";
import JSZip from "jszip";
import { createClient } from "@/lib/supabase/server";
import { getActiveBrand } from "@/lib/brand";
import { fetchAssetBytes } from "@/lib/storage/fetch";
import { hashtagsText, kitManifest, slugify, type ExportPost } from "@/lib/content/export";

export const maxDuration = 60;

// Downloads a single post's "kit" as a zip: the final video (or voiceover),
// the caption, the hashtags, and a small metadata file — everything needed to
// post it by hand on any platform.
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const brand = await getActiveBrand();
  const supabase = await createClient();

  const { data: item } = await supabase
    .from("content_items")
    .select("id, title, status, proposed_date, platforms, caption, hashtags, video_asset_id, voiceover_asset_id")
    .eq("id", id)
    .eq("brand_id", brand.id)
    .maybeSingle();
  if (!item) return new NextResponse("Not found", { status: 404 });

  const { data: kitRow } = await supabase.from("brand_kits").select("identity").eq("brand_id", brand.id).maybeSingle();
  const identity = parseIdentity((kitRow as { identity?: unknown } | null)?.identity);
  const post: ExportPost = {
    id: item.id,
    title: item.title,
    status: item.status,
    proposed_date: item.proposed_date,
    platforms: item.platforms ?? [],
    // As it would be published: with the brand's sign-off and hashtags.
    caption: withSignOff(item.caption ?? "", identity),
    hashtags: withBrandHashtags((item.hashtags ?? []) as string[], identity),
    hasVideo: Boolean(item.video_asset_id),
  };
  const slug = slugify(post.title);

  const zip = new JSZip();
  zip.file("caption.txt", post.caption);
  zip.file("hashtags.txt", hashtagsText(post.hashtags));
  zip.file("post.json", kitManifest(post));

  if (item.video_asset_id) {
    // The kit's video counts against the storage's free daily downloads, and
    // waits when what is left is needed by today's scheduled posts.
    const { checkRead, noteRead } = await import("@/lib/storage/read-budget");
    const decision = await checkRead(item.video_asset_id, "preview");
    if (!decision.ok) return new NextResponse(`The kit is paused to keep today's free downloads for your scheduled posts (${decision.reason}). It works again at 5:30 am India time.`, { status: 503 });
    const video = await fetchAssetBytes(supabase, item.video_asset_id);
    if (video) {
      zip.file(`video-${slug}.mp4`, video.bytes);
      await noteRead(item.video_asset_id, "preview", { bytes: video.bytes.byteLength });
    }
  } else if (item.voiceover_asset_id) {
    const audio = await fetchAssetBytes(supabase, item.voiceover_asset_id);
    if (audio) zip.file(`voiceover-${slug}.mp3`, audio.bytes);
  }

  // The slide images of a carousel or image post, numbered in order. The
  // column arrives with migration 0025; before it there are simply none.
  const { data: slideRow } = await supabase.from("content_items").select("slide_asset_ids").eq("id", item.id).maybeSingle();
  const slideIds = Array.isArray(slideRow?.slide_asset_ids) ? (slideRow.slide_asset_ids as string[]) : [];
  for (const [index, assetId] of slideIds.entries()) {
    const image = await fetchAssetBytes(supabase, assetId);
    if (image) zip.file(`slides/${String(index + 1).padStart(2, "0")}-${slug}.jpg`, image.bytes);
  }

  const buffer = await zip.generateAsync({ type: "arraybuffer" });
  return new NextResponse(buffer, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="kit-${slug}.zip"`,
    },
  });
}
