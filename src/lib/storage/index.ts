import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { MAX_DIRECT_UPLOAD_BYTES, MAX_SUPABASE_UPLOAD_BYTES, objectKey } from "./keys";
import { pickTarget, type PoolTarget } from "./pool";
import { deleteObject, presignUpload, testConnection, type S3Credentials } from "./s3";
import { accessTokenFor, deleteFile, fileMeta, folderCheck, startUpload } from "./drive";
import { isSafeDriveId, metadataMatches } from "./drive-core";

export type TargetRow = {
  id: string;
  brand_id: string;
  name: string;
  provider: string;
  endpoint: string;
  region: string;
  bucket: string;
  capacity_bytes: number;
  enabled: boolean;
  priority: number;
  secret_id: string | null;
};

export const TARGET_COLUMNS = "id, brand_id, name, provider, endpoint, region, bucket, capacity_bytes, enabled, priority, secret_id";

// Before migration 0008 is applied there are simply no targets yet.
export async function loadTargets(supabase: SupabaseClient, brandId: string): Promise<TargetRow[]> {
  const { data, error } = await supabase
    .from("storage_targets")
    .select(TARGET_COLUMNS)
    .eq("brand_id", brandId)
    .order("priority")
    .order("name");
  if (error) {
    if (error.code === "PGRST205" || error.code === "42P01") return [];
    throw new Error(error.message);
  }
  return (data ?? []) as TargetRow[];
}

export async function usageByTarget(supabase: SupabaseClient, brandId: string): Promise<Map<string, number>> {
  const { data, error } = await supabase
    .from("media_assets")
    .select("storage_target_id, size_bytes")
    .eq("brand_id", brandId)
    .not("storage_target_id", "is", null);
  if (error) throw new Error(error.message);
  const used = new Map<string, number>();
  for (const row of (data ?? []) as { storage_target_id: string; size_bytes: number | null }[]) {
    used.set(row.storage_target_id, (used.get(row.storage_target_id) ?? 0) + Number(row.size_bytes ?? 0));
  }
  return used;
}

// Credentials are read on the server only, from Vault, through the service role.
export async function secretFor(target: TargetRow): Promise<Record<string, string>> {
  if (!target.secret_id) throw new Error(`"${target.name}" has no saved credentials.`);
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("get_storage_target_secret", { p_target: target.id });
  if (error || typeof data !== "string") throw new Error(`Credentials for "${target.name}" could not be read.`);
  try {
    return JSON.parse(data) as Record<string, string>;
  } catch {
    throw new Error(`Credentials for "${target.name}" are not in the expected format.`);
  }
}

export async function credentialsFor(target: TargetRow): Promise<S3Credentials> {
  const secret = await secretFor(target);
  if (!secret.accessKeyId || !secret.secretAccessKey) throw new Error(`Credentials for "${target.name}" are incomplete.`);
  return {
    endpoint: target.endpoint,
    region: target.region,
    bucket: target.bucket,
    accessKeyId: secret.accessKeyId,
    secretAccessKey: secret.secretAccessKey,
  };
}

async function driveToken(target: TargetRow): Promise<string> {
  const secret = await secretFor(target);
  if (!secret.refreshToken) throw new Error(`"${target.name}" is not connected to Google. Connect it again.`);
  return accessTokenFor(secret.refreshToken);
}

export async function testTarget(target: TargetRow): Promise<void> {
  if (target.provider === "google_drive") {
    await folderCheck(await driveToken(target), target.bucket);
    return;
  }
  await testConnection(await credentialsFor(target), target.brand_id);
}

// Confirms a browser upload to Drive really created the expected file in the
// app's folder before it is recorded.
export async function verifyDriveUpload(target: TargetRow, fileId: string, expectedName: string): Promise<void> {
  if (!isSafeDriveId(fileId)) throw new Error("The upload returned an invalid file id.");
  const meta = await fileMeta(await driveToken(target), fileId);
  if (!metadataMatches(meta, target.bucket, expectedName)) throw new Error("The uploaded file does not match this upload.");
}

export type UploadPlan =
  | { mode: "s3"; key: string; url: string; contentType: string; targetId: string }
  | { mode: "drive"; key: string; url: string; contentType: string; targetId: string }
  | { mode: "supabase"; key: string; url: null; contentType: string; targetId: null };

// Chooses a target with room and prepares the upload for it. With no targets
// connected, the original Supabase Storage path is used.
export async function prepareUpload(
  supabase: SupabaseClient,
  brandId: string,
  name: string,
  mime: string,
  size: number,
): Promise<UploadPlan> {
  const targets = await loadTargets(supabase, brandId);
  const key = objectKey(brandId, name, mime, crypto.randomUUID());

  if (targets.length === 0) {
    if (size > MAX_SUPABASE_UPLOAD_BYTES) {
      throw new Error("This file is over the 500 MB limit. Connect a storage target in Storage to upload larger files.");
    }
    return { mode: "supabase", key, url: null, contentType: mime, targetId: null };
  }
  if (size > MAX_DIRECT_UPLOAD_BYTES) throw new Error("Files over 5 GB are not supported yet.");

  const used = await usageByTarget(supabase, brandId);
  const pool: PoolTarget[] = targets.map((t) => ({
    id: t.id,
    name: t.name,
    capacityBytes: Number(t.capacity_bytes),
    usedBytes: used.get(t.id) ?? 0,
    enabled: t.enabled,
    priority: t.priority,
  }));
  const chosen = pickTarget(pool, size);
  if (!chosen) {
    throw new Error("Every storage target is full or disabled. Free up space or add a target in Storage.");
  }
  const target = targets.find((t) => t.id === chosen.id)!;

  if (target.provider === "google_drive") {
    const url = await startUpload(await driveToken(target), target.bucket, key, mime, size);
    return { mode: "drive", key, url, contentType: mime, targetId: target.id };
  }
  const url = await presignUpload(await credentialsFor(target), key, mime);
  return { mode: "s3", key, url, contentType: mime, targetId: target.id };
}

export type StoredRef = {
  storage_path: string | null;
  storage_target_id: string | null;
  external_id?: string | null;
};

// Removes a stored file from whichever place holds it.
export async function removeStored(supabase: SupabaseClient, brandId: string, ref: StoredRef): Promise<void> {
  if (!ref.storage_path) return;
  if (!ref.storage_target_id) {
    await supabase.storage.from("media").remove([ref.storage_path]);
    return;
  }
  const target = (await loadTargets(supabase, brandId)).find((t) => t.id === ref.storage_target_id);
  if (!target) return;
  if (target.provider === "google_drive") {
    if (ref.external_id) await deleteFile(await driveToken(target), ref.external_id);
    return;
  }
  await deleteObject(await credentialsFor(target), ref.storage_path);
}
