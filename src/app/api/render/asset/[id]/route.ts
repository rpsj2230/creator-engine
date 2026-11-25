import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { boxAccessToken, credentialsFor, secretFor, type TargetRow, TARGET_COLUMNS } from "@/lib/storage";
import { accessTokenFor, downloadFile } from "@/lib/storage/drive";
import { presignRead } from "@/lib/storage/s3";
import { isSafeDriveId } from "@/lib/storage/drive-core";
import { downloadBoxFile } from "@/lib/storage/box";
import { isSafeBoxId } from "@/lib/storage/box-core";
import { isStorageCapError } from "@/lib/media/pictures";

export const maxDuration = 120;

// The storage's refusal, passed on so the worker can tell a daily download
// cap (wait for it to renew) from a real failure.
async function upstreamError(upstream: Response): Promise<NextResponse> {
  const text = (await upstream.text().catch(() => "")).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
  if (isStorageCapError(text)) return new NextResponse(`storage download cap reached: ${text}`, { status: 503 });
  return new NextResponse(`Upstream error (HTTP ${upstream.status})${text ? `: ${text}` : ""}`, { status: 502 });
}

// Streams one media asset's bytes to the render worker, authorized by the cron
// secret (the worker has no user session). Unlike the member-facing media route
// it always returns the bytes, so the worker needs a single authenticated GET
// and never has to follow a signed-URL redirect.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!cronAuthorized(request)) return new NextResponse("Unauthorized", { status: 401 });
  if (!adminConfigured()) return new NextResponse("SUPABASE_SECRET_KEY is not set", { status: 503 });
  const { id } = await params;
  const admin = createAdminClient();
  const { data: asset } = await admin
    .from("media_assets")
    .select("storage_path, storage_target_id, external_id, mime_type")
    .eq("id", id)
    .maybeSingle();
  if (!asset || !asset.storage_path) return new NextResponse("Not found", { status: 404 });
  const contentType = asset.mime_type ?? "application/octet-stream";

  // Supabase-hosted: sign a short-lived URL and stream it back.
  if (!asset.storage_target_id) {
    const { data } = await admin.storage.from("media").createSignedUrl(asset.storage_path, 3600);
    if (!data) return new NextResponse("Not found", { status: 404 });
    const upstream = await fetch(data.signedUrl);
    if (!upstream.ok || !upstream.body) return upstreamError(upstream);
    return new Response(upstream.body, { headers: { "Content-Type": contentType } });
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

  const url = await presignRead(await credentialsFor(row), asset.storage_path);
  const upstream = await fetch(url);
  if (!upstream.ok || !upstream.body) return upstreamError(upstream);
  return new Response(upstream.body, { headers: { "Content-Type": contentType } });
}
