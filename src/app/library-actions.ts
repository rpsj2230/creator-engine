"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { canEdit, getActiveBrand, getUser } from "@/lib/brand";
import { kindFromMime } from "@/lib/campaigns/types";

function go(kind: "error" | "notice", message: string): never {
  redirect(`/library?${kind}=${encodeURIComponent(message)}`);
}

const recordInput = z.object({
  title: z.string().trim().min(1).max(200),
  storagePath: z.string().min(3),
  mime: z.string().min(1).max(200),
  size: z.number().int().nonnegative(),
  tags: z.array(z.string()).default([]),
});

// Called by the uploader after a file lands in storage, to record its
// metadata. Returns a result rather than redirecting, so the client can show
// per-file progress.
export async function recordAsset(
  input: z.infer<typeof recordInput>,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const parsed = recordInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const brand = await getActiveBrand();
  if (!canEdit(brand.role)) return { ok: false, error: "You do not have permission to add media." };
  // The path must sit under this brand's folder, matching the storage policy.
  if (!parsed.data.storagePath.startsWith(`${brand.id}/`)) return { ok: false, error: "Unexpected upload path." };
  const user = await getUser();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("media_assets")
    .insert({
      brand_id: brand.id,
      kind: kindFromMime(parsed.data.mime),
      title: parsed.data.title.slice(0, 200),
      storage_path: parsed.data.storagePath,
      mime_type: parsed.data.mime,
      size_bytes: parsed.data.size,
      tags: parsed.data.tags.map((t) => t.trim()).filter(Boolean).slice(0, 20),
      uploaded_by: user.id,
    })
    .select("id")
    .single();
  if (error || !data) return { ok: false, error: error?.message ?? "Could not save the file." };
  revalidatePath("/library");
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
  revalidatePath("/library");
  go("notice", "Note added to the library.");
}

export async function deleteAsset(formData: FormData) {
  const brand = await getActiveBrand();
  if (!canEdit(brand.role)) go("error", "You do not have permission to remove media.");
  const supabase = await createClient();
  const { data: asset } = await supabase
    .from("media_assets")
    .select("storage_path")
    .eq("id", String(formData.get("id")))
    .eq("brand_id", brand.id)
    .maybeSingle();
  if (asset?.storage_path) {
    await supabase.storage.from("media").remove([asset.storage_path]);
  }
  const { error } = await supabase.from("media_assets").delete().eq("id", String(formData.get("id"))).eq("brand_id", brand.id);
  if (error) go("error", error.message);
  revalidatePath("/library");
  go("notice", "Removed from the library.");
}
