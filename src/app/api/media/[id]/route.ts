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
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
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

  // The TeraBox archive: the app asks TeraBox for a short-lived link and
  // streams the video, passing on the player's byte range so seeking works.
  if (row.provider === "terabox") {
    const { teraboxFor, readArchiveHealth } = await import("@/lib/storage/archive");
    try {
      const upstream = await (await teraboxFor(row)).fetchArchived(asset.external_id ?? null, asset.storage_path, request.headers.get("range") ?? undefined);
      const headers: Record<string, string> = { "Content-Type": asset.mime_type ?? "video/mp4", "Cache-Control": "private, max-age=600", "Accept-Ranges": "bytes" };
      for (const h of ["content-length", "content-range"]) {
        const v = upstream.headers.get(h);
        if (v) headers[h] = v;
      }
      return new Response(upstream.body, { status: upstream.status, headers });
    } catch (error) {
      const { recordArchiveHealth } = await import("@/lib/storage/archive");
      const { createAdminClient } = await import("@/lib/supabase/admin");
      const { TeraboxError } = await import("@/lib/storage/terabox-core");
      if (error instanceof TeraboxError) await recordArchiveHealth(createAdminClient(), row.brand_id, { ok: false, error }).catch(() => undefined);
      const health = await readArchiveHealth(createAdminClient(), row.brand_id).catch(() => null);
      const note = health?.state === "broken" ? "The TeraBox archive is not connected right now; see Needs me." : "The video could not be read from TeraBox just now; try again in a minute.";
      return new NextResponse(note, { status: 503, headers: { "Cache-Control": "no-store" } });
    }
  }

  // A video watched in the app is counted against the storage's free daily
  // downloads, and paused when what is left is needed by today's scheduled
  // posts (read-budget.ts). Pictures are small and not counted.
  if (String(asset.mime_type ?? "").startsWith("video/")) {
    const { checkRead, noteRead } = await import("@/lib/storage/read-budget");
    const decision = await checkRead(id, "preview");
    if (!decision.ok) {
      return new NextResponse(`Preview paused to keep today's free downloads for your scheduled posts (${decision.reason}). It works again at 5:30 am India time.`, { status: 503, headers: { "Cache-Control": "no-store" } });
    }
    await noteRead(id, "preview");
  }
  const url = await presignRead(await credentialsFor(row), asset.storage_path);
  return NextResponse.redirect(url, { status: 302, headers: { "Cache-Control": "private, max-age=3600" } });
}
