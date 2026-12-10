import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { boxAccessToken, credentialsFor, secretFor, type TargetRow, TARGET_COLUMNS } from "@/lib/storage";
import { accessTokenFor, downloadFile } from "@/lib/storage/drive";
import { presignRead } from "@/lib/storage/s3";
import { isSafeDriveId } from "@/lib/storage/drive-core";
import { downloadBoxFile } from "@/lib/storage/box";
import { isSafeBoxId } from "@/lib/storage/box-core";
import { gpuMayRead, gpuWorker } from "@/lib/media/presenter-gpu";

export const maxDuration = 120;


// Gives the render worker one media asset, authorized by the cron secret (the
// worker has no user session). Files in S3-compatible storage (Backblaze B2)
// and Supabase Storage: a redirect to a short-lived signed link, so the
// worker downloads straight from the storage and nothing passes through or
// stays in the app. Google Drive and Box need the app's own sign-in, so
// those bytes are streamed through (never stored).
//
// A graphics card's worker (presenter-gpu.ts) uses its own key and may read
// only the voice and look files of the lip-sync parts its run holds.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const cron = cronAuthorized(request);
  const gpu = cron ? null : gpuWorker(request);
  if (!cron && !gpu) return new NextResponse("Unauthorized", { status: 401 });
  if (!adminConfigured()) return new NextResponse("SUPABASE_SECRET_KEY is not set", { status: 503 });
  const { id } = await params;
  const admin = createAdminClient();
  if (gpu && !(await gpuMayRead(admin, gpu.runId, id))) return new NextResponse("Unauthorized", { status: 401 });
  const { data: asset } = await admin
    .from("media_assets")
    .select("storage_path, storage_target_id, external_id, mime_type, size_bytes")
    .eq("id", id)
    .maybeSingle();
  if (!asset || !asset.storage_path) return new NextResponse("Not found", { status: 404 });
  const contentType = asset.mime_type ?? "application/octet-stream";

  // Supabase-hosted: sign a short-lived URL and stream it back.
  if (!asset.storage_target_id) {
    const { data } = await admin.storage.from("media").createSignedUrl(asset.storage_path, 3600);
    if (!data) return new NextResponse("Not found", { status: 404 });
    return NextResponse.redirect(data.signedUrl, { status: 302, headers: { "Cache-Control": "no-store" } });
  }

  const { data: target } = await admin.from("storage_targets").select(TARGET_COLUMNS).eq("id", asset.storage_target_id).maybeSingle();
  if (!target) return new NextResponse("Not found", { status: 404 });
  const row = target as unknown as TargetRow;

  if (row.provider === "google_drive") {
    if (!asset.external_id || !isSafeDriveId(asset.external_id)) return new NextResponse("Not found", { status: 404 });
    const secret = await secretFor(row);
    const upstream = await downloadFile(await accessTokenFor(secret.refreshToken), asset.external_id);
    return new Response(upstream.body, { headers: { "Content-Type": contentType } });
  }
  if (row.provider === "box") {
    if (!asset.external_id || !isSafeBoxId(asset.external_id)) return new NextResponse("Not found", { status: 404 });
    const upstream = await downloadBoxFile(await boxAccessToken(row), asset.external_id);
    return new Response(upstream.body, { headers: { "Content-Type": contentType } });
  }

  if (row.provider === "terabox") {
    const { teraboxFor } = await import("@/lib/storage/archive");
    try {
      const link = await (await teraboxFor(row)).playLink(asset.external_id ?? null, asset.storage_path);
      const upstream = await fetch(link.url, { headers: link.headers });
      if (!upstream.ok) return new NextResponse("Not available", { status: 503 });
      return new Response(upstream.body, { headers: { "Content-Type": contentType } });
    } catch {
      return new NextResponse("Not available", { status: 503 });
    }
  }

  // S3-compatible storage (Backblaze B2): the worker is sent straight to the
  // file with a short-lived signed link, so the bytes never pass through
  // the app (no app bandwidth, nothing kept anywhere but the storage).
  // Counted against the storage's free daily downloads; work that can wait
  // (?for=background) is refused when today's scheduled posts need the rest.
  // ?portion=0.2: only part of the file is read (a teaser reads the opening).
  const purpose = request.nextUrl.searchParams.get("for") === "background" ? "background" : "render";
  const portion = Math.min(1, Math.max(0.05, Number(request.nextUrl.searchParams.get("portion")) || 1));
  const { checkRead, noteRead } = await import("@/lib/storage/read-budget");
  const size = Number((asset as { size_bytes?: number | null }).size_bytes ?? 0);
  const decision = await checkRead(id, purpose, portion < 1 && size > 0 ? size * portion : undefined);
  if (!decision.ok) return new NextResponse(`Download budget: ${decision.reason}`, { status: 503, headers: { "Cache-Control": "no-store" } });
  await noteRead(id, purpose, portion < 1 && size > 0 ? { bytes: size * portion } : {});
  const url = await presignRead(await credentialsFor(row), asset.storage_path);
  return NextResponse.redirect(url, { status: 302, headers: { "Cache-Control": "no-store" } });
}
