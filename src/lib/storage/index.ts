import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { MAX_DIRECT_UPLOAD_BYTES, MAX_SUPABASE_UPLOAD_BYTES, objectKey } from "./keys";
import { pickTarget, type PoolTarget } from "./pool";
import { deleteObject, presignUpload, testConnection, type S3Credentials } from "./s3";
import { accessTokenFor, deleteFile, fileMeta, folderCheck, startUpload } from "./drive";
import { isSafeDriveId, metadataMatches } from "./drive-core";
import { basename, boxMetadataMatches, isSafeBoxId, uploadModeFor } from "./box-core";
import { boxFileMeta, boxFolderCheck, deleteBoxFile, refreshBox } from "./box";
import { isArchiveProvider, isS3Provider } from "./terabox-core";
import { TeraboxClient } from "./terabox";

async function teraboxClient(target: TargetRow): Promise<TeraboxClient> {
  const secret = await secretFor(target);
  if (!secret.cookie) throw new Error("No TeraBox login is saved. Connect TeraBox again in Storage.");
  return new TeraboxClient(secret.cookie);
}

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

// Box rotates its refresh token on every use. The new one is saved before the
// access token is used, so the connection keeps working.
export async function boxAccessToken(target: TargetRow): Promise<string> {
  const secret = await secretFor(target);
  if (!secret.refreshToken) throw new Error(`"${target.name}" is not connected to Box. Connect it again.`);
  let renewed;
  try {
    renewed = await refreshBox(secret.refreshToken);
  } catch (error) {
    throw new Error(`The Box connection has expired. Connect Box again in Storage. (${error instanceof Error ? error.message : ""})`.trim());
  }
  const admin = createAdminClient();
  const { error } = await admin.rpc("set_storage_target_secret_service", {
    p_target: target.id,
    p_secret: JSON.stringify({ refreshToken: renewed.refreshToken }),
  });
  if (error) throw new Error("Could not save the renewed Box connection. Connect Box again in Storage.");
  return renewed.accessToken;
}

// Allows browser uploads from the app's addresses on an S3-compatible bucket.
// Returns false when the key may not change the bucket's settings.
export async function allowBrowserUploads(target: TargetRow): Promise<boolean> {
  if (target.provider === "google_drive" || target.provider === "box") return true;
  try {
    const { adminConfigured, createAdminClient } = await import("@/lib/supabase/admin");
    const { readAppAddresses } = await import("@/lib/app-addresses-server");
    const { peopleOrder } = await import("@/lib/app-addresses");
    const addresses = adminConfigured() ? peopleOrder(await readAppAddresses(createAdminClient())) : [];
    const origins = [...new Set([...addresses, process.env.APP_BASE_URL?.trim()].filter((x): x is string => Boolean(x)))];
    if (origins.length === 0) return false;
    const { setUploadCors } = await import("./s3");
    await setUploadCors(await credentialsFor(target), origins);
    return true;
  } catch {
    return false;
  }
}

export async function testTarget(target: TargetRow): Promise<void> {
  if (isArchiveProvider(target.provider)) {
    await (await teraboxClient(target)).probe();
    return;
  }
  if (target.provider === "google_drive") {
    await folderCheck(await driveToken(target), target.bucket);
    return;
  }
  if (target.provider === "box") {
    await boxFolderCheck(await boxAccessToken(target), target.bucket);
    return;
  }
  await testConnection(await credentialsFor(target), target.brand_id);
}

// Confirms a browser upload to Google Drive or Box created the expected file in
// the app's folder before it is recorded.
export async function verifyExternalUpload(target: TargetRow, fileId: string, storagePath: string): Promise<void> {
  if (target.provider === "google_drive") {
    if (!isSafeDriveId(fileId)) throw new Error("The upload returned an invalid file id.");
    const meta = await fileMeta(await driveToken(target), fileId);
    if (!metadataMatches(meta, target.bucket, storagePath)) throw new Error("The uploaded file does not match this upload.");
    return;
  }
  if (target.provider === "box") {
    if (!isSafeBoxId(fileId)) throw new Error("The upload returned an invalid file id.");
    const meta = await boxFileMeta(await boxAccessToken(target), fileId);
    if (!boxMetadataMatches(meta, target.bucket, basename(storagePath))) throw new Error("The uploaded file does not match this upload.");
    return;
  }
  throw new Error("This storage target does not use external file ids.");
}

export type UploadPlan =
  | { mode: "s3"; key: string; url: string; contentType: string; targetId: string }
  | { mode: "drive"; key: string; url: string; contentType: string; targetId: string }
  | {
      mode: "box";
      key: string;
      contentType: string;
      targetId: string;
      accessToken: string;
      folderId: string;
      name: string;
      size: number;
      uploadMode: "small" | "chunked";
    }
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
  // The TeraBox archive only keeps published videos moved there; new files never go to it.
  const targets = (await loadTargets(supabase, brandId)).filter((t) => !isArchiveProvider(t.provider));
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
  if (target.provider === "box") {
    return {
      mode: "box",
      key,
      contentType: mime,
      targetId: target.id,
      accessToken: await boxAccessToken(target),
      folderId: target.bucket,
      name: basename(key),
      size,
      uploadMode: uploadModeFor(size),
    };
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
  if (target.provider === "box") {
    if (ref.external_id && isSafeBoxId(ref.external_id)) await deleteBoxFile(await boxAccessToken(target), ref.external_id);
    return;
  }
  if (isArchiveProvider(target.provider)) {
    await (await teraboxClient(target)).remove([ref.storage_path]);
    return;
  }
  await deleteObject(await credentialsFor(target), ref.storage_path);
}

import { kindFromMime } from "@/lib/campaigns/types";
import { uploadSmallToBox } from "./box-upload-server";

// Uploads bytes the server generated (a voiceover, a rendered video) to the
// chosen storage, and records a media asset. Returns the new asset id.
export async function uploadGenerated(
  supabase: SupabaseClient,
  brandId: string,
  filename: string,
  mime: string,
  bytes: ArrayBuffer,
  uploadedBy: string | null,
): Promise<string> {
  const size = bytes.byteLength;
  const plan = await prepareUpload(supabase, brandId, filename, mime, size);
  let externalId: string | null = null;

  if (plan.mode === "supabase") {
    const { error } = await supabase.storage.from("media").upload(plan.key, bytes, { contentType: mime, upsert: false });
    if (error) throw new Error(error.message);
  } else if (plan.mode === "s3") {
    const res = await fetch(plan.url, { method: "PUT", headers: { "Content-Type": plan.contentType }, body: bytes });
    if (!res.ok) throw new Error(`Storage refused the upload (HTTP ${res.status}).`);
  } else if (plan.mode === "drive") {
    const res = await fetch(plan.url, { method: "PUT", headers: { "Content-Type": plan.contentType }, body: bytes });
    if (!res.ok) throw new Error(`Google Drive refused the upload (HTTP ${res.status}).`);
    externalId = ((await res.json()) as { id?: string }).id ?? null;
    if (!externalId) throw new Error("Google Drive did not return the file.");
  } else {
    externalId = await uploadSmallToBox(plan.accessToken, plan.folderId, plan.name, mime, bytes);
  }

  const { data, error } = await supabase
    .from("media_assets")
    .insert({
      brand_id: brandId,
      kind: kindFromMime(mime),
      title: filename,
      storage_path: plan.key,
      storage_target_id: plan.mode === "supabase" ? null : plan.targetId,
      external_id: externalId,
      mime_type: mime,
      size_bytes: size,
      uploaded_by: uploadedBy,
    })
    .select("id")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Could not record the generated file.");
  return data.id;
}

// An upload destination for a file produced by an external worker (the video
// renderer), so the worker can PUT the bytes directly instead of posting them
// through the app (which has a small request-body limit). Prefers an
// S3-compatible target; otherwise a Supabase signed upload URL. Drive/Box are
// skipped here because they need the size or a chunked session up front.
export type GeneratedUploadTarget = {
  method: "PUT";
  url: string;
  headers: Record<string, string>;
  storage_path: string;
  storage_target_id: string | null;
};

export async function prepareGeneratedUpload(
  supabase: SupabaseClient,
  brandId: string,
  name: string,
  mime: string,
): Promise<GeneratedUploadTarget> {
  const key = objectKey(brandId, name, mime, crypto.randomUUID());
  const targets = await loadTargets(supabase, brandId);
  const used = await usageByTarget(supabase, brandId);
  const room = targets.filter((t) => t.enabled && isS3Provider(t.provider) && Number(t.capacity_bytes) - (used.get(t.id) ?? 0) > 0);
  // Among the storages of the first priority with room: when there are
  // several (two Backblaze accounts), the least loaded, so both fill up and
  // are read evenly. A finished video counts the downloads already spoken for
  // (read today, and videos waiting there to be published); other files, space.
  const first = room.length ? Math.min(...room.map((t) => t.priority)) : 0;
  const pool = room.filter((t) => t.priority === first);
  let s3 = pool[0];
  if (pool.length > 1) {
    const { budgetForProvider, isFinishedVideoName, pickByLoad } = await import("./read-budget-core");
    const finished = isFinishedVideoName(name);
    const { readsToday, pendingByTarget } = await import("./read-budget");
    const [reads, pending] = finished ? await Promise.all([readsToday(supabase, brandId), pendingByTarget(supabase, brandId)]) : [new Map<string, number>(), new Map<string, number>()];
    const chosen = pickByLoad(
      pool.map((t) => ({ id: t.id, capacityBytes: Number(t.capacity_bytes), usedBytes: used.get(t.id) ?? 0, dailyBudget: budgetForProvider(t.provider), readToday: reads.get(t.id) ?? 0, pendingBytes: pending.get(t.id) ?? 0 })),
      0,
      finished,
    );
    s3 = pool.find((t) => t.id === chosen?.id) ?? pool[0];
  }
  if (s3) {
    const url = await presignUpload(await credentialsFor(s3), key, mime);
    return { method: "PUT", url, headers: { "Content-Type": mime }, storage_path: key, storage_target_id: s3.id };
  }

  const { data, error } = await supabase.storage.from("media").createSignedUploadUrl(key);
  if (error || !data) throw new Error(error?.message ?? "Could not create an upload URL.");
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const signed = data.signedUrl.startsWith("http")
    ? data.signedUrl
    : `${base?.replace(/\/$/, "")}/storage/v1${data.signedUrl.startsWith("/") ? "" : "/"}${data.signedUrl}`;
  if (!base && !data.signedUrl.startsWith("http")) throw new Error("NEXT_PUBLIC_SUPABASE_URL is not set.");
  return { method: "PUT", url: signed, headers: { "Content-Type": mime, "x-upsert": "true" }, storage_path: key, storage_target_id: null };
}

// Where the identical second copy of a finished file goes: another enabled
// S3-compatible storage (another Backblaze account) with room for it. Null
// when there is no other one; then a single copy is kept, as before.
export async function prepareMirrorUpload(supabase: SupabaseClient, brandId: string, name: string, mime: string, mainTargetId: string | null): Promise<GeneratedUploadTarget | null> {
  if (!mainTargetId) return null;
  const targets = await loadTargets(supabase, brandId);
  const used = await usageByTarget(supabase, brandId);
  const other = targets
    .filter((t) => t.id !== mainTargetId && t.enabled && isS3Provider(t.provider) && Number(t.capacity_bytes) - (used.get(t.id) ?? 0) > 200 * 1024 * 1024)
    .sort((a, b) => a.priority - b.priority || (used.get(a.id) ?? 0) / Number(a.capacity_bytes) - (used.get(b.id) ?? 0) / Number(b.capacity_bytes))[0];
  if (!other) return null;
  const key = objectKey(brandId, name, mime, crypto.randomUUID());
  const url = await presignUpload(await credentialsFor(other), key, mime);
  return { method: "PUT", url, headers: { "Content-Type": mime }, storage_path: key, storage_target_id: other.id };
}

// Records a media asset for a file a worker uploaded with prepareGeneratedUpload.
export async function registerGeneratedAsset(
  supabase: SupabaseClient,
  brandId: string,
  asset: { storage_path: string; storage_target_id: string | null; external_id?: string | null; name: string; mime: string; size: number; uploadedBy?: string | null },
): Promise<string> {
  const { data, error } = await supabase
    .from("media_assets")
    .insert({
      brand_id: brandId,
      kind: kindFromMime(asset.mime),
      title: asset.name,
      storage_path: asset.storage_path,
      storage_target_id: asset.storage_target_id,
      external_id: asset.external_id ?? null,
      mime_type: asset.mime,
      size_bytes: asset.size,
      uploaded_by: asset.uploadedBy ?? null,
    })
    .select("id")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Could not record the file.");
  return data.id;
}
