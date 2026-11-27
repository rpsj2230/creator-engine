import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { boxAccessToken, credentialsFor, secretFor, type TargetRow, TARGET_COLUMNS } from "@/lib/storage";
import { accessTokenFor, downloadFile } from "@/lib/storage/drive";
import { presignRead } from "@/lib/storage/s3";
import { isSafeDriveId } from "@/lib/storage/drive-core";
import { downloadBoxFile } from "@/lib/storage/box";
import { isSafeBoxId } from "@/lib/storage/box-core";

export type AssetBytes = { bytes: ArrayBuffer; mime: string };

// A temporary public URL for an asset, for services that pull the file
// themselves (Meta's video publishing). Works for Supabase and S3-compatible
// storage; returns null for Drive/Box (not publicly fetchable without auth).
export async function signedAssetUrl(supabase: SupabaseClient, assetId: string, expirySeconds = 3600): Promise<string | null> {
  const { data: asset } = await supabase
    .from("media_assets")
    .select("storage_path, storage_target_id")
    .eq("id", assetId)
    .maybeSingle();
  if (!asset || !asset.storage_path) return null;
  if (!asset.storage_target_id) {
    const { data } = await supabase.storage.from("media").createSignedUrl(asset.storage_path, expirySeconds);
    return data?.signedUrl ?? null;
  }
  const { data: target } = await supabase.from("storage_targets").select(TARGET_COLUMNS).eq("id", asset.storage_target_id).maybeSingle();
  if (!target) return null;
  const row = target as unknown as TargetRow;
  if (row.provider === "google_drive" || row.provider === "box" || row.provider === "terabox") return null;
  return presignRead(await credentialsFor(row), asset.storage_path);
}

// Fetches one media asset's bytes server-side, from whichever provider holds it.
// Used to bundle a post's video into a downloadable kit. Returns null if the
// asset is missing or unreadable. Respects the caller's row-level security.
export async function fetchAssetBytes(supabase: SupabaseClient, assetId: string): Promise<AssetBytes | null> {
  const { data: asset } = await supabase
    .from("media_assets")
    .select("storage_path, storage_target_id, external_id, mime_type")
    .eq("id", assetId)
    .maybeSingle();
  if (!asset || !asset.storage_path) return null;
  const mime = asset.mime_type ?? "application/octet-stream";

  if (!asset.storage_target_id) {
    const { data } = await supabase.storage.from("media").createSignedUrl(asset.storage_path, 600);
    if (!data) return null;
    const res = await fetch(data.signedUrl);
    if (!res.ok) return null;
    return { bytes: await res.arrayBuffer(), mime };
  }

  const { data: target } = await supabase.from("storage_targets").select(TARGET_COLUMNS).eq("id", asset.storage_target_id).maybeSingle();
  if (!target) return null;
  const row = target as unknown as TargetRow;

  if (row.provider === "google_drive") {
    if (!asset.external_id || !isSafeDriveId(asset.external_id)) return null;
    const secret = await secretFor(row);
    const upstream = await downloadFile(await accessTokenFor(secret.refreshToken), asset.external_id);
    return { bytes: await new Response(upstream.body).arrayBuffer(), mime };
  }
  if (row.provider === "box") {
    if (!asset.external_id || !isSafeBoxId(asset.external_id)) return null;
    const upstream = await downloadBoxFile(await boxAccessToken(row), asset.external_id);
    return { bytes: await new Response(upstream.body).arrayBuffer(), mime };
  }
  if (row.provider === "terabox") {
    const { teraboxFor } = await import("./archive");
    try {
      const bytes = await (await teraboxFor(row)).download(asset.external_id ?? null, asset.storage_path);
      return { bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, mime };
    } catch {
      return null;
    }
  }

  const url = await presignRead(await credentialsFor(row), asset.storage_path);
  const res = await fetch(url);
  if (!res.ok) return null;
  return { bytes: await res.arrayBuffer(), mime };
}
