"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getActiveBrand } from "@/lib/brand";
import { BUCKET_NAME_PATTERN, GB } from "@/lib/storage/keys";
import { TARGET_COLUMNS, allowBrowserUploads, secretFor, testTarget, type TargetRow } from "@/lib/storage";
import { explainStorageError, normalizeTarget } from "@/lib/storage/target-input";
import { listBucketNames } from "@/lib/storage/s3";
import { revokeToken } from "@/lib/storage/drive";
import { revokeBox } from "@/lib/storage/box";

function go(kind: "error" | "notice", message: string): never {
  redirect(`/storage?${kind}=${encodeURIComponent(message)}`);
}

const targetInput = z.object({
  name: z.string().trim().min(2, "Give the target a name.").max(80),
  provider: z.enum(["cloudflare_r2", "backblaze_b2", "s3_compatible"]),
  endpoint: z.string().trim().min(4, "Enter the endpoint address.").max(300),
  region: z.string().trim().max(40).optional(),
  bucket: z.string().trim().regex(BUCKET_NAME_PATTERN, "Enter the bucket name exactly as it is shown (letters, numbers and hyphens; capitals count)."),
  capacity_gb: z.coerce.number().positive("Enter the free or paid capacity in GB.").max(100000),
  priority: z.coerce.number().int().min(0).max(1000),
  access_key_id: z.string().trim().min(8, "Enter the access key ID.").max(200),
  secret_access_key: z.string().trim().min(16, "Enter the secret access key.").max(400),
});

// The buckets a key can see at an endpoint, or null when the service will not say.
async function bucketsVisible(t: { endpoint: string; region: string; accessKeyId: string; secretAccessKey: string }): Promise<string[] | null> {
  return listBucketNames({ endpoint: t.endpoint, region: t.region, bucket: "", accessKeyId: t.accessKeyId, secretAccessKey: t.secretAccessKey });
}

export async function addStorageTarget(formData: FormData) {
  const parsed = targetInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) go("error", parsed.error.issues[0].message);
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go("error", "Only the brand owner can add storage.");
  const input = parsed.data;
  // The endpoint, region and keys made right for the provider, with a plain
  // reason when something cannot be right (a master key, swapped keys).
  let fixed;
  try {
    fixed = normalizeTarget({ provider: input.provider, endpoint: input.endpoint, region: input.region ?? "", accessKeyId: input.access_key_id, secretAccessKey: input.secret_access_key });
  } catch (error) {
    go("error", error instanceof Error ? error.message : "Check the connection details.");
  }
  const endpoint = fixed!.endpoint;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("storage_targets")
    .insert({
      brand_id: brand.id,
      name: input.name,
      provider: input.provider,
      endpoint,
      region: fixed!.region,
      bucket: input.bucket,
      capacity_bytes: Math.round(input.capacity_gb * GB),
      priority: input.priority,
    })
    .select("id")
    .single();
  if (error || !data) {
    go("error", error?.code === "23505" ? "A target with this name or bucket already exists." : error?.message ?? "Could not add the target.");
  }

  const { error: secretError } = await supabase.rpc("set_storage_target_secret", {
    p_target: data.id,
    p_secret: JSON.stringify({ accessKeyId: fixed!.accessKeyId, secretAccessKey: fixed!.secretAccessKey }),
  });
  if (secretError) {
    await supabase.from("storage_targets").delete().eq("id", data.id);
    go("error", `Could not save the credentials: ${secretError.message}`);
  }

  // Keep the target only if it actually works.
  const { data: fresh } = await supabase.from("storage_targets").select(TARGET_COLUMNS).eq("id", data.id).single();
  try {
    await testTarget(fresh as unknown as TargetRow);
  } catch (e) {
    await supabase.from("storage_targets").delete().eq("id", data.id);
    const message = e instanceof Error ? e.message : "";
    // A bucket that cannot be found: say which buckets this key can see.
    let seen = "";
    if (/nosuchbucket|bucket.*(not exist|not found)/i.test(message)) {
      const names = await bucketsVisible(fixed!).catch(() => null);
      seen = names === null ? "" : names.length ? ` This key can see: ${names.join(", ")}.` : " This key can see no bucket at this endpoint: the endpoint may be for another region, or the key may be limited to another bucket.";
    }
    go("error", `Not saved, because the connection failed. ${explainStorageError(input.provider, message, fixed!.accessKeyId)}${seen}`.trim());
  }

  // Uploads go straight from the browser to the bucket, which the bucket
  // allows only for the addresses in its CORS rules. They are set when the
  // key may set them; otherwise the owner is told how to set them.
  const corsSet = await allowBrowserUploads(fresh as unknown as TargetRow);
  revalidatePath("/storage");
  go(
    "notice",
    corsSet
      ? `"${input.name}" connected and tested, and uploads from this app are allowed on the bucket.`
      : `"${input.name}" connected and tested. One more step so uploads from your browser work: ${input.provider === "backblaze_b2" ? "Backblaze → Buckets → your bucket → CORS Rules → “Share everything in this bucket with all HTTPS origins”, apply to the S3 Compatible API (or both) → Update CORS Rules." : "in the bucket's CORS settings, allow PUT and GET from this app's addresses."}`,
  );
}

export async function testStorageTarget(formData: FormData) {
  const brand = await getActiveBrand();
  const supabase = await createClient();
  const { data } = await supabase
    .from("storage_targets")
    .select(TARGET_COLUMNS)
    .eq("id", String(formData.get("id")))
    .eq("brand_id", brand.id)
    .maybeSingle();
  if (!data) go("error", "Target not found.");
  try {
    await testTarget(data as unknown as TargetRow);
  } catch (e) {
    const provider = (data as unknown as TargetRow).provider;
    go("error", `Test failed: ${provider === "backblaze_b2" || provider === "cloudflare_r2" || provider === "s3_compatible" ? explainStorageError(provider, e instanceof Error ? e.message : "") : e instanceof Error ? e.message : "unknown error"}`);
  }
  go("notice", "Connection works. A test file was written and removed.");
}

export async function toggleStorageTarget(formData: FormData) {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go("error", "Only the brand owner can change storage.");
  const supabase = await createClient();
  const { error } = await supabase
    .from("storage_targets")
    .update({ enabled: formData.get("enabled") === "true" })
    .eq("id", String(formData.get("id")))
    .eq("brand_id", brand.id);
  if (error) go("error", error.message);
  revalidatePath("/storage");
  go("notice", formData.get("enabled") === "true" ? "Target enabled." : "Target paused. New uploads will skip it.");
}

export async function removeStorageTarget(formData: FormData) {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go("error", "Only the brand owner can remove storage.");
  const id = String(formData.get("id"));
  const supabase = await createClient();
  const { data: row } = await supabase.from("storage_targets").select(TARGET_COLUMNS).eq("id", id).eq("brand_id", brand.id).maybeSingle();
  const { count } = await supabase
    .from("media_assets")
    .select("id", { count: "exact", head: true })
    .eq("storage_target_id", id)
    .eq("brand_id", brand.id);
  if ((count ?? 0) > 0) go("error", `This target still holds ${count} files. Remove them from the library first.`);
  if (row && (row as unknown as TargetRow).provider === "google_drive") {
    try {
      const secret = await secretFor(row as unknown as TargetRow);
      if (secret.refreshToken) await revokeToken(secret.refreshToken);
    } catch {
      // Revoking is best effort; the connection is still removed below.
    }
  }
  if (row && (row as unknown as TargetRow).provider === "box") {
    try {
      const secret = await secretFor(row as unknown as TargetRow);
      if (secret.refreshToken) await revokeBox(secret.refreshToken);
    } catch {
      // Best effort.
    }
  }
  const { error } = await supabase.from("storage_targets").delete().eq("id", id).eq("brand_id", brand.id);
  if (error) go("error", error.message);
  revalidatePath("/storage");
  go("notice", "Target removed.");
}
