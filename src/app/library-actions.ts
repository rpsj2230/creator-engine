"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { canEdit, getActiveBrand, getUser } from "@/lib/brand";
import { kindFromMime } from "@/lib/campaigns/types";
import { TARGET_COLUMNS, prepareUpload, removeStored, verifyExternalUpload, type TargetRow } from "@/lib/storage";

function go(kind: "error" | "notice", message: string): never {
  redirect(`/brain/media?${kind}=${encodeURIComponent(message)}`);
}

const prepareInput = z.object({
  name: z.string().trim().min(1).max(260),
  mime: z.string().trim().min(1).max(200),
  size: z.number().int().positive(),
});

// Step 1 of an upload: picks a storage target with room and, for S3-compatible
// targets, issues a short-lived upload URL. Only brand editors get one.
export async function prepareUploadAction(input: z.infer<typeof prepareInput>) {
  const parsed = prepareInput.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: parsed.error.issues[0].message };
  const brand = await getActiveBrand();
  if (!canEdit(brand.role)) return { ok: false as const, error: "You do not have permission to add media." };
  try {
    const plan = await prepareUpload(await createClient(), brand.id, parsed.data.name, parsed.data.mime, parsed.data.size);
    return { ok: true as const, ...plan };
  } catch (error) {
    return { ok: false as const, error: error instanceof Error ? error.message : "Could not prepare the upload." };
  }
}

// Removes a file that was uploaded but could not be recorded, so nothing is left
// behind without a library entry. Only inside the caller's brand folder.
export async function discardUploadAction(key: string, targetId: string | null, externalId: string | null) {
  const brand = await getActiveBrand();
  if (!canEdit(brand.role) || !key.startsWith(`${brand.id}/`)) return;
  await removeStored(await createClient(), brand.id, { storage_path: key, storage_target_id: targetId, external_id: externalId });
}

const recordInput = z.object({
  title: z.string().trim().min(1).max(200),
  storagePath: z.string().min(3),
  storageTargetId: z.string().uuid().nullable(),
  externalId: z.string().max(200).nullable().optional(),
  mime: z.string().min(1).max(200),
  size: z.number().int().nonnegative(),
  tags: z.array(z.string()).default([]),
});

// Step 2 of an upload: records the file once its bytes are stored.
export async function recordAsset(
  input: z.infer<typeof recordInput>,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const parsed = recordInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const brand = await getActiveBrand();
  if (!canEdit(brand.role)) return { ok: false, error: "You do not have permission to add media." };
  if (!parsed.data.storagePath.startsWith(`${brand.id}/`)) return { ok: false, error: "Unexpected upload path." };
  const user = await getUser();
  const supabase = await createClient();

  let externalId: string | null = null;
  if (parsed.data.storageTargetId) {
    const { data: target } = await supabase
      .from("storage_targets")
      .select(TARGET_COLUMNS)
      .eq("id", parsed.data.storageTargetId)
      .eq("brand_id", brand.id)
      .maybeSingle();
    if (!target) return { ok: false, error: "That storage target no longer exists." };
    const provider = (target as unknown as TargetRow).provider;
    if (provider === "google_drive" || provider === "box") {
      if (!parsed.data.externalId) return { ok: false, error: "The upload did not return a file id." };
      try {
        await verifyExternalUpload(target as unknown as TargetRow, parsed.data.externalId, parsed.data.storagePath);
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "Could not verify the upload." };
      }
      externalId = parsed.data.externalId;
    }
  }
  const { data, error } = await supabase
    .from("media_assets")
    .insert({
      brand_id: brand.id,
      kind: kindFromMime(parsed.data.mime),
      title: parsed.data.title.slice(0, 200),
      storage_path: parsed.data.storagePath,
      storage_target_id: parsed.data.storageTargetId,
      external_id: externalId,
      mime_type: parsed.data.mime,
      size_bytes: parsed.data.size,
      tags: parsed.data.tags.map((t) => t.trim()).filter(Boolean).slice(0, 20),
      uploaded_by: user.id,
    })
    .select("id")
    .single();
  if (error || !data) return { ok: false, error: error?.message ?? "Could not save the file." };
  revalidatePath("/brain/media");
  return { ok: true, id: data.id };
}

const textInput = z.object({
  title: z.string().trim().min(2, "Give it a short title.").max(200),
  body: z.string().trim().min(3, "Add some text.").max(20000),
  tags: z.string().trim().max(400).optional(),
});

export async function addTextAsset(formData: FormData) {
  const parsed = textInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) go("error", parsed.error.issues[0].message);
  const brand = await getActiveBrand();
  if (!canEdit(brand.role)) go("error", "You do not have permission to add to the library.");
  const user = await getUser();
  const supabase = await createClient();
  const tags = (parsed.data.tags ?? "").split(/[\s,]+/).map((t) => t.replace(/^#/, "")).filter(Boolean).slice(0, 20);
  const { error } = await supabase.from("media_assets").insert({
    brand_id: brand.id,
    kind: "text",
    title: parsed.data.title,
    body: parsed.data.body,
    tags,
    uploaded_by: user.id,
  });
  if (error) go("error", error.message);
  revalidatePath("/brain/media");
  go("notice", "Note added to the library.");
}

export async function deleteAsset(formData: FormData) {
  const brand = await getActiveBrand();
  if (!canEdit(brand.role)) go("error", "You do not have permission to remove media.");
  const supabase = await createClient();
  const { data: asset } = await supabase
    .from("media_assets")
    .select("storage_path, storage_target_id, external_id")
    .eq("id", String(formData.get("id")))
    .eq("brand_id", brand.id)
    .maybeSingle();
  if (asset) {
    try {
      await removeStored(supabase, brand.id, asset);
    } catch (error) {
      go("error", `Could not remove the file from storage: ${error instanceof Error ? error.message : "unknown error"}`);
    }
  }
  const { error } = await supabase.from("media_assets").delete().eq("id", String(formData.get("id"))).eq("brand_id", brand.id);
  if (error) go("error", error.message);
  revalidatePath("/brain/media");
  go("notice", "Removed from the library.");
}

const metaInput = z.object({
  id: z.string().uuid(),
  description: z.string().trim().max(1000),
  tags: z.string().trim().max(400),
});

// Lets the owner describe a file so agents can use it: what it shows, where and when.
export async function updateAssetMeta(formData: FormData) {
  const parsed = metaInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) go("error", parsed.error.issues[0].message);
  const brand = await getActiveBrand();
  if (!canEdit(brand.role)) go("error", "You do not have permission to edit the library.");
  const supabase = await createClient();
  const tags = parsed.data.tags.split(/[\s,]+/).map((t) => t.replace(/^#/, "")).filter(Boolean).slice(0, 20);
  const { error } = await supabase
    .from("media_assets")
    .update({ description: parsed.data.description || null, tags })
    .eq("id", parsed.data.id)
    .eq("brand_id", brand.id);
  if (error) go("error", error.message);
  revalidatePath("/brain/media");
  go("notice", "Description saved.");
}
