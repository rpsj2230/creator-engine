"use server";

import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { createFootagePost } from "@/lib/media/footage-post";
import { cleanContext, footageMode } from "@/lib/media/footage-narration";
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

export type AutoTagHint = { prefer?: string | null; skip?: string[] };
export type AutoTagResult =
  // `model` is the one that worked and `failed` the ones that cannot: pass both
  // back as the hint for the next file, so each file does not repeat the search.
  | { ok: true; tags: string[]; description: string; by: "ai" | "filename"; note?: string; model?: string; failed?: string[] }
  | { ok: false; error: string };

// Describes and tags one image or video by looking at it. The browser sends a
// small copy (a frame, for a video); a model that can see writes a title, a
// description and tags, which are saved on the asset. Tags the owner already
// added are kept. Without a model that can see, tags are taken from the file
// name instead, and the reason is reported.
export async function autoTagAsset(assetId: string, thumb: string, hint: AutoTagHint = {}): Promise<AutoTagResult> {
  const brand = await getActiveBrand();
  if (!canEdit(brand.role)) return { ok: false, error: "You do not have permission to edit the library." };
  const { validThumb, filenameTags, looksLikeFilename, cleanTags } = await import("@/lib/ai/vision-core");
  if (!validThumb(thumb)) return { ok: false, error: "The preview could not be read." };
  const supabase = await createClient();
  const { data: asset } = await supabase.from("media_assets").select("id, kind, title, description, tags").eq("id", assetId).eq("brand_id", brand.id).maybeSingle();
  if (!asset) return { ok: false, error: "File not found." };
  if (asset.kind !== "image" && asset.kind !== "video") return { ok: false, error: "Only images and videos can be described by looking at them." };
  const existing = cleanTags((asset.tags ?? []) as string[], 20);

  let seen: Awaited<ReturnType<typeof import("@/lib/ai/vision").describeImage>> = { ok: false, reason: "The server is missing SUPABASE_SECRET_KEY, so AI work cannot run yet.", failed: [], tried: 0 };
  if (adminConfigured()) {
    const { describeImage } = await import("@/lib/ai/vision");
    const { data: owner } = await supabase.from("brand_members").select("user_id").eq("brand_id", brand.id).eq("role", "owner").limit(1).maybeSingle();
    const user = await getUser();
    seen = await describeImage({ ownerId: (owner?.user_id as string | undefined) ?? user.id, brandId: brand.id, dataUrl: thumb, kind: asset.kind, filename: asset.title, hint: { prefer: typeof hint.prefer === "string" ? hint.prefer.slice(0, 200) : null, skip: Array.isArray(hint.skip) ? hint.skip.filter((m) => typeof m === "string").slice(0, 50) : [] } });
  }

  if (seen.ok) {
    const tags = cleanTags([...existing, ...seen.tags], 20);
    const update: Record<string, unknown> = { tags };
    // The owner's own words are never overwritten.
    if (!asset.description?.trim() && seen.description) update.description = seen.description;
    if (seen.title && looksLikeFilename(asset.title)) update.title = seen.title;
    const { error } = await supabase.from("media_assets").update(update).eq("id", assetId).eq("brand_id", brand.id);
    if (error) return { ok: false, error: error.message };
    revalidatePath("/brain/media");
    return { ok: true, tags, description: (update.description as string | undefined) ?? asset.description ?? "", by: "ai", model: seen.model, failed: seen.failed };
  }

  // No model could look at it: fall back to what the file name says.
  const tags = cleanTags([...existing, ...filenameTags(asset.title)], 20);
  if (tags.length > existing.length) {
    await supabase.from("media_assets").update({ tags }).eq("id", assetId).eq("brand_id", brand.id);
    revalidatePath("/brain/media");
  }
  return { ok: true, tags, description: asset.description ?? "", by: "filename", note: seen.reason, failed: seen.failed };
}

// Starts editing one of the owner's videos into a short. A post is created for
// it and handed to the worker, which listens to the footage, keeps the parts
// worth keeping, cuts, captions and renders. The post then waits for approval
// like any other. Leaving the page does not stop the work.
export async function makeShortFromFootage(formData: FormData) {
  const assetId = String(formData.get("id") ?? "");
  const brand = await getActiveBrand();
  const back = (kind: "notice" | "error", message: string): never => redirect(`/brain/media?${kind}=${encodeURIComponent(message)}`);
  if (brand.role !== "owner") back("error", "Only the brand owner can do this.");
  if (!adminConfigured()) back("error", "The server is missing SUPABASE_SECRET_KEY, so the worker cannot be given this job yet.");
  const user = await getUser();
  const supabase = await createClient();
  const { data: asset } = await supabase.from("media_assets").select("id, title, kind, tags").eq("id", assetId).eq("brand_id", brand.id).maybeSingle();
  if (!asset || asset.kind !== "video") back("error", "Choose a video from the library.");
  const brief = { mode: footageMode(formData.get("mode")), context: cleanContext(formData.get("context")) };
  const language = String(formData.get("language") ?? "") === "Hindi" ? "Hindi" : String(formData.get("language") ?? "") === "English" ? "English" : brand.primary_language;
  const made = await createFootagePost(createAdminClient(), { brandId: brand.id, userId: user.id, language, asset: { id: asset!.id as string, title: asset!.title as string }, brief });
  if (!made.ok) back("error", made.error);
  revalidatePath("/", "layout");
  const what =
    brief.mode === "narrate"
      ? "it cuts the video into clips, an AI model looks at each one, the writer turns that and your notes into a voiceover, and the chosen voice reads it"
      : brief.mode === "montage"
        ? "it cuts the video into its best shots and joins them to music"
        : brief.mode === "talk"
          ? "it listens to it, keeps the parts worth keeping, cuts and captions"
          : "if you are speaking it keeps your voice and cuts the talk down; if nobody speaks, an AI model looks at the clips and a voiceover is written and read for it";
  redirect(`/content/${(made as { contentId: string }).contentId}?notice=${encodeURIComponent(`Started. The worker is editing this footage into a short: ${what}. It usually takes a few minutes; a notification (the bell) tells you when it is ready. You can leave this page.`)}`);
}
