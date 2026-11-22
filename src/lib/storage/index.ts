import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { deleteObject, presignRead, presignUpload } from "./s3";
import { objectKey, readS3Config, uploadLimitFor, type S3Config } from "./keys";

export type StorageMode = "s3" | "supabase";

export function storageMode(): StorageMode {
  return readS3Config(process.env) ? "s3" : "supabase";
}

export type UploadPlan =
  | { mode: "s3"; key: string; url: string; contentType: string }
  | { mode: "supabase"; key: string; url: null; contentType: string };

export async function prepareUpload(brandId: string, name: string, mime: string, size: number): Promise<UploadPlan> {
  const mode = storageMode();
  const limit = uploadLimitFor(mode);
  if (size > limit) {
    throw new Error(`This file is over the ${Math.round(limit / 1024 ** 3 * 10) / 10} GB limit for this storage.`);
  }
  const key = objectKey(brandId, name, mime, crypto.randomUUID());
  if (mode === "s3") {
    return { mode, key, url: await presignUpload(key, mime), contentType: mime };
  }
  return { mode, key, url: null, contentType: mime };
}

// Short-lived viewing links for thumbnails, whichever backend holds the file.
export async function readUrls(supabase: SupabaseClient, paths: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (paths.length === 0) return out;
  if (storageMode() === "s3") {
    await Promise.all(paths.map(async (p) => out.set(p, await presignRead(p))));
    return out;
  }
  const { data } = await supabase.storage.from("media").createSignedUrls(paths, 3600);
  for (const s of data ?? []) if (s.signedUrl && s.path) out.set(s.path, s.signedUrl);
  return out;
}

export async function removeObject(supabase: SupabaseClient, key: string): Promise<void> {
  if (storageMode() === "s3") {
    await deleteObject(key);
    return;
  }
  await supabase.storage.from("media").remove([key]);
}

export type { S3Config };
