import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { registerGeneratedAsset, removeStored } from "@/lib/storage";
import { SLIDE_TAG } from "@/lib/media/slides-queue";

export const maxDuration = 60;

type Uploaded = { storage_path?: string; storage_target_id?: string | null; external_id?: string | null; size?: number };
type CompleteBody = { contentId?: string; ok?: boolean; files?: Uploaded[]; error?: string };

// The worker reports the outcome of drawing a post's slides here. On success the
// uploaded images are recorded in order and the previous set, if any, is
// removed; on failure the reason is kept so the owner can try again.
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
  const { data: item } = await admin.from("content_items").select("id, brand_id, title, slide_asset_ids").eq("id", body.contentId).maybeSingle();
  if (!item) return NextResponse.json({ error: "Content not found" }, { status: 404 });

  const failed = async (message: string) => {
    await admin.from("content_items").update({ slides_status: "failed", slides_error: message.slice(0, 500) }).eq("id", body.contentId);
  };
  if (!body.ok) {
    await failed(body.error ?? "Drawing the slides failed.");
    return NextResponse.json({ ok: true });
  }
  const files = (body.files ?? []).filter((f): f is Uploaded & { storage_path: string } => typeof f.storage_path === "string" && f.storage_path.length > 0);
  if (files.length === 0) {
    await failed("The worker reported success but uploaded no slides.");
    return NextResponse.json({ error: "No files" }, { status: 400 });
  }

  const ids: string[] = [];
  try {
    for (const [index, file] of files.entries()) {
      ids.push(
        await registerGeneratedAsset(admin, item.brand_id, {
          storage_path: file.storage_path,
          storage_target_id: file.storage_target_id ?? null,
          external_id: file.external_id ?? null,
          name: `Slide ${index + 1} of ${files.length}: ${String(item.title).slice(0, 80)}`,
          mime: "image/jpeg",
          size: Number(file.size) > 0 ? Number(file.size) : 0,
          uploadedBy: null,
        }),
      );
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not record the slides.";
    await failed(message);
    return NextResponse.json({ error: message }, { status: 200 });
  }
  await admin.from("media_assets").update({ tags: [SLIDE_TAG] }).in("id", ids);

  const previous = ((item.slide_asset_ids ?? []) as string[]).filter((id) => !ids.includes(id));
  await admin.from("content_items").update({ slide_asset_ids: ids, slides_status: "ready", slides_error: null }).eq("id", body.contentId);

  // The set these replace is no longer shown anywhere, so its files are removed.
  if (previous.length > 0) {
    const { data: old } = await admin.from("media_assets").select("id, storage_path, storage_target_id, external_id").in("id", previous).contains("tags", [SLIDE_TAG]);
    for (const asset of old ?? []) {
      try {
        await removeStored(admin, item.brand_id, asset);
      } catch {
        // A file that cannot be removed is left; the record still goes.
      }
    }
    if ((old ?? []).length > 0) await admin.from("media_assets").delete().in("id", (old ?? []).map((a) => a.id));
  }

  await admin.from("notifications").insert({
    brand_id: item.brand_id,
    type: "video",
    title: files.length === 1 ? "Image ready to review" : "Slides ready to review",
    body: `"${item.title}" now has ${files.length === 1 ? "its branded image" : `${files.length} branded slide images`}. Review and approve.`,
    link: `/content/${body.contentId}`,
  });
  return NextResponse.json({ ok: true, count: ids.length });
}
