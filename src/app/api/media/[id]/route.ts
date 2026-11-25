import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { boxAccessToken, credentialsFor, secretFor, type TargetRow, TARGET_COLUMNS } from "@/lib/storage";
import { accessTokenFor, downloadFile } from "@/lib/storage/drive";
import { presignRead } from "@/lib/storage/s3";
import { isSafeDriveId } from "@/lib/storage/drive-core";
import { downloadBoxFile } from "@/lib/storage/box";
import { isSafeBoxId } from "@/lib/storage/box-core";

// Serves one library file to a signed-in member of its brand. Row-level
// security decides who may see the file; the storage location stays private.
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: asset } = await supabase
    .from("media_assets")
    .select("storage_path, storage_target_id, external_id, mime_type")
    .eq("id", id)
    .maybeSingle();
  if (!asset || !asset.storage_path) return new NextResponse("Not found", { status: 404 });

  if (!asset.storage_target_id) {
    const { data } = await supabase.storage.from("media").createSignedUrl(asset.storage_path, 3600);
    if (!data) return new NextResponse("Not found", { status: 404 });
    return NextResponse.redirect(data.signedUrl, { status: 302, headers: { "Cache-Control": "private, max-age=3600" } });
  }

  const { data: target } = await supabase.from("storage_targets").select(TARGET_COLUMNS).eq("id", asset.storage_target_id).maybeSingle();
  if (!target) return new NextResponse("Not found", { status: 404 });
  const row = target as unknown as TargetRow;

  if (row.provider === "google_drive") {
    if (!asset.external_id || !isSafeDriveId(asset.external_id)) return new NextResponse("Not found", { status: 404 });
    const secret = await secretFor(row);
    const upstream = await downloadFile(await accessTokenFor(secret.refreshToken), asset.external_id);
    return new Response(upstream.body, {
      headers: {
        "Content-Type": asset.mime_type ?? "application/octet-stream",
        "Cache-Control": "private, max-age=600",
      },
    });
  }

  if (row.provider === "box") {
    if (!asset.external_id || !isSafeBoxId(asset.external_id)) return new NextResponse("Not found", { status: 404 });
    const upstream = await downloadBoxFile(await boxAccessToken(row), asset.external_id);
    return new Response(upstream.body, {
      headers: { "Content-Type": asset.mime_type ?? "application/octet-stream", "Cache-Control": "private, max-age=600" },
    });
  }

  const url = await presignRead(await credentialsFor(row), asset.storage_path);
  return NextResponse.redirect(url, { status: 302, headers: { "Cache-Control": "private, max-age=3600" } });
}
