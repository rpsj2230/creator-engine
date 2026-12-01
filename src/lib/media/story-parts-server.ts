import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { registerGeneratedAsset, removeStored } from "@/lib/storage";
import { STORY_TAG, storyOf, storyPartTag } from "./story-cuts";

export type UploadedPart = { storage_path?: string; storage_target_id?: string | null; size?: number; seconds?: number };

// Records a video's Instagram Story parts (in order, tagged with their place)
// and removes the parts of an earlier build of the same video. With fewer
// than two parts, only the old ones go.
export async function recordStoryParts(admin: SupabaseClient, brandId: string, contentId: string, title: string, uploaded: UploadedPart[] | null | undefined): Promise<number> {
  const parts = (Array.isArray(uploaded) ? uploaded : []).filter((p) => typeof p?.storage_path === "string" && p.storage_path);
  const kept: string[] = [];
  if (parts.length >= 2) {
    for (const [i, part] of parts.entries()) {
      const id = await registerGeneratedAsset(admin, brandId, {
        storage_path: part.storage_path as string,
        storage_target_id: part.storage_target_id ?? null,
        external_id: null,
        name: `story-${contentId}-${i + 1}.mp4`,
        mime: "video/mp4",
        size: Number(part.size) > 0 ? Number(part.size) : 0,
        uploadedBy: null,
      });
      await admin.from("media_assets").update({ tags: [STORY_TAG, storyOf(contentId), storyPartTag(i + 1, parts.length)], description: `Instagram Story part ${i + 1} of ${parts.length} of the video for “${title.slice(0, 150)}”.` }).eq("id", id);
      kept.push(id);
    }
  }
  let olderQuery = admin.from("media_assets").select("id, storage_path, storage_target_id, external_id").eq("brand_id", brandId).contains("tags", [storyOf(contentId)]);
  if (kept.length > 0) olderQuery = olderQuery.not("id", "in", `(${kept.join(",")})`);
  const { data: older } = await olderQuery;
  for (const asset of older ?? []) {
    try {
      await removeStored(admin, brandId, asset);
    } catch {
      // A file that cannot be removed is left; the record still goes.
    }
  }
  if ((older ?? []).length > 0) await admin.from("media_assets").delete().in("id", (older ?? []).map((a) => a.id));
  return kept.length;
}

// Records a long video's Instagram teaser and removes an earlier one.
export async function recordTeaser(admin: SupabaseClient, brandId: string, contentId: string, title: string, uploaded: UploadedPart | null | undefined): Promise<string | null> {
  if (!uploaded || typeof uploaded.storage_path !== "string" || !uploaded.storage_path) return null;
  const { TEASER_TAG, teaserOf } = await import("./teaser");
  const id = await registerGeneratedAsset(admin, brandId, {
    storage_path: uploaded.storage_path,
    storage_target_id: uploaded.storage_target_id ?? null,
    external_id: null,
    name: `teaser-${contentId}.mp4`,
    mime: "video/mp4",
    size: Number(uploaded.size) > 0 ? Number(uploaded.size) : 0,
    uploadedBy: null,
  });
  await admin.from("media_assets").update({ tags: [TEASER_TAG, teaserOf(contentId)], description: `The Instagram teaser of the long video “${title.slice(0, 150)}”.` }).eq("id", id);
  const { data: older } = await admin.from("media_assets").select("id, storage_path, storage_target_id, external_id").eq("brand_id", brandId).contains("tags", [teaserOf(contentId)]).neq("id", id);
  for (const asset of older ?? []) {
    try {
      await removeStored(admin, brandId, asset);
    } catch {
      // A file that cannot be removed is left; the record still goes.
    }
  }
  if ((older ?? []).length > 0) await admin.from("media_assets").delete().in("id", (older ?? []).map((a) => a.id));
  return id;
}


// A video's light preview (360p, about 3 MB): played in the app instead of
// the full file, so watching costs little of the storage's free downloads.
// The previous preview of the same post is removed.
export async function recordPreview(admin: SupabaseClient, brandId: string, contentId: string, uploaded: UploadedPart | null | undefined): Promise<boolean> {
  if (!uploaded || typeof uploaded.storage_path !== "string" || !uploaded.storage_path) return false;
  const { PREVIEW_TAG, previewOf } = await import("./system-media");
  const id = await registerGeneratedAsset(admin, brandId, {
    storage_path: uploaded.storage_path,
    storage_target_id: uploaded.storage_target_id ?? null,
    external_id: null,
    name: `preview-${contentId}.mp4`,
    mime: "video/mp4",
    size: Number(uploaded.size) > 0 ? Number(uploaded.size) : 0,
    uploadedBy: null,
  });
  await admin.from("media_assets").update({ tags: [PREVIEW_TAG, previewOf(contentId)], description: "A light copy of the post's video for watching in the app." }).eq("id", id);
  const { data: older } = await admin.from("media_assets").select("id, storage_path, storage_target_id, external_id").eq("brand_id", brandId).contains("tags", [previewOf(contentId)]).neq("id", id);
  for (const asset of older ?? []) {
    try {
      await removeStored(admin, brandId, asset);
    } catch {
      // A file that cannot be removed is left; the record still goes.
    }
  }
  if ((older ?? []).length > 0) await admin.from("media_assets").delete().in("id", (older ?? []).map((a) => a.id));
  return true;
}
