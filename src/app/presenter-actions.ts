"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getActiveBrand } from "@/lib/brand";
import {
  addLook,
  cleanLabel,
  MAX_LOOKS,
  PRESENTER_CORNERS,
  PRESENTER_COVERS,
  PRESENTER_SCOPES,
  PRESENTER_TAG,
  PRESENTER_VOICE_SCOPES,
  redoLook,
  removeLook,
  withLookChange,
  type PresenterSettings,
} from "@/lib/media/presenter-core";
import { loadPresenter, updatePresenter } from "@/lib/media/presenter";

// The owner as presenter of their own videos (presenter-core.ts): the
// settings, the looks (clips of the owner in different outfits) and each
// post's own choice. Only the brand owner may change them.

function go(kind: "error" | "notice", message: string, to = "/settings"): never {
  redirect(`${to}${to.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(message)}#presenter`);
}

async function owner() {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go("error", "Only the brand owner can change the presenter.");
  return { brand, supabase: await createClient() };
}

async function save(supabase: Awaited<ReturnType<typeof createClient>>, brandId: string, change: (p: PresenterSettings) => PresenterSettings): Promise<PresenterSettings> {
  try {
    return await updatePresenter(supabase, brandId, change);
  } catch (error) {
    go("error", error instanceof Error ? error.message : "The presenter settings could not be saved.");
  }
}

// Starts the presenter workflow at once (the owner asked), for a look to prepare.
async function startWorker(): Promise<void> {
  try {
    const { startPresenterWorker } = await import("@/lib/worker-dispatch");
    await startPresenterWorker();
  } catch {
    // The next lip-sync, or the owner's next look, starts it later.
  }
}

const oneOf = <T extends string>(value: FormDataEntryValue | null, options: readonly T[]): T | null =>
  typeof value === "string" && (options as readonly string[]).includes(value) ? (value as T) : null;

export async function savePresenterSettings(formData: FormData) {
  const { brand, supabase } = await owner();
  const enabled = formData.get("enabled") === "on";
  const consent = formData.get("consent") === "on";
  const scope = oneOf(formData.get("scope"), PRESENTER_SCOPES);
  const voiceScope = oneOf(formData.get("voice_scope"), PRESENTER_VOICE_SCOPES);
  const corner = oneOf(formData.get("corner"), PRESENTER_CORNERS);
  const covers = oneOf(formData.get("covers"), PRESENTER_COVERS);
  if (!scope || !voiceScope || !corner || !covers) go("error", "Choose which videos show you, where your voice is used, the corner and the covers.");
  if (enabled && !consent) go("error", "Tick the box to confirm the clips and the recording are of you, then save again.");

  const recording = String(formData.get("voice_asset") ?? "");
  let voiceAssetId: string | null = null;
  if (recording) {
    const { data: asset } = await supabase.from("media_assets").select("id, kind").eq("id", recording).eq("brand_id", brand.id).maybeSingle();
    if (!asset || asset.kind !== "audio") go("error", "That recording is no longer in the Media library. Choose another audio file.");
    voiceAssetId = recording;
  }
  if (enabled && !voiceAssetId) go("error", "Choose the recording of your voice: a presenter video speaks in your cloned voice.");

  const next = await save(supabase, brand.id, (p) => ({ ...p, enabled, consent, scope, voiceScope, corner, covers, voiceAssetId }));
  revalidatePath("/settings");
  const ready = next.looks.filter((l) => l.status === "ready" && !l.paused).length;
  if (!enabled) go("notice", "Saved. The presenter is off: new videos are made as before.");
  go(
    "notice",
    ready > 0
      ? `Saved. New ${scope === "all" ? "videos" : scope === "shorts" ? "short videos" : "posts you switch on"} show you in one of your ${ready} look(s), in your cloned voice.`
      : "Saved. Add a look below: once it is prepared (about an hour and a quarter), new videos show you.",
  );
}

export async function addPresenterLook(formData: FormData) {
  const { brand, supabase } = await owner();
  const assetId = String(formData.get("look_asset") ?? "");
  const label = cleanLabel(formData.get("look_label"));
  const blur = formData.get("look_blur") === "on";
  if (!assetId) go("error", "Choose a video of yourself from the Media library.");
  if (!label) go("error", "Name the look, for example “Navy shirt”.");
  const { data: asset } = await supabase.from("media_assets").select("id, kind, tags").eq("id", assetId).eq("brand_id", brand.id).maybeSingle();
  if (!asset || asset.kind !== "video") go("error", "That video is no longer in the Media library.");

  const current = await loadPresenter(supabase, brand.id);
  if (!current.consent) go("error", "First tick the confirmation above and save, then add your looks.");
  if (current.looks.some((l) => l.id === assetId)) go("error", "That video is already one of your looks.");
  if (current.looks.length >= MAX_LOOKS) go("error", `At most ${MAX_LOOKS} looks. Remove one first.`);

  await save(supabase, brand.id, (p) => addLook(p, { id: assetId, label, blur }));
  // The clip is now the presenter's: never picked as a scene picture.
  const tags = ((asset as { tags?: string[] | null }).tags ?? []).filter((t) => t !== PRESENTER_TAG);
  await supabase.from("media_assets").update({ tags: [...tags, PRESENTER_TAG] }).eq("id", assetId).eq("brand_id", brand.id);
  await startWorker();
  revalidatePath("/settings");
  go("notice", `Look “${label}” added. The worker prepares it now (about an hour and a quarter); you will be told when it is ready.`);
}

export async function changePresenterLook(formData: FormData) {
  const { brand, supabase } = await owner();
  const lookId = String(formData.get("look_id") ?? "");
  const op = String(formData.get("op") ?? "");
  const current = await loadPresenter(supabase, brand.id);
  const look = current.looks.find((l) => l.id === lookId);
  if (!look) go("error", "That look is no longer there.");

  if (op === "pause" || op === "resume") {
    await save(supabase, brand.id, (p) => withLookChange(p, lookId, { paused: op === "pause" }));
    revalidatePath("/settings");
    go("notice", op === "pause" ? `“${look.label}” is left out of new videos until you resume it.` : `“${look.label}” takes turns in new videos again.`);
  }
  if (op === "redo") {
    await save(supabase, brand.id, (p) => redoLook(p, lookId));
    await startWorker();
    revalidatePath("/settings");
    go("notice", `“${look.label}” will be prepared again (about an hour and a quarter). Until then it is left out of new videos.`);
  }
  if (op === "remove") {
    await save(supabase, brand.id, (p) => removeLook(p, lookId));
    // The worker's files for the look go; the original clip stays in the
    // library, free to use again as a picture.
    const made = [look.hdAssetId, look.dataAssetId].filter((id): id is string => Boolean(id));
    if (made.length > 0) {
      const { data: rows } = await supabase.from("media_assets").select("id, storage_path, storage_target_id, external_id").in("id", made).eq("brand_id", brand.id);
      const { removeStored } = await import("@/lib/storage");
      for (const row of (rows ?? []) as { id: string; storage_path: string; storage_target_id: string | null; external_id: string | null }[]) {
        try {
          await removeStored(supabase, brand.id, row);
          await supabase.from("media_assets").delete().eq("id", row.id).eq("brand_id", brand.id);
        } catch {
          // Left for the storage clean-up.
        }
      }
    }
    const { data: source } = await supabase.from("media_assets").select("tags").eq("id", lookId).eq("brand_id", brand.id).maybeSingle();
    if (source) await supabase.from("media_assets").update({ tags: ((source as { tags?: string[] | null }).tags ?? []).filter((t) => t !== PRESENTER_TAG) }).eq("id", lookId).eq("brand_id", brand.id);
    revalidatePath("/settings");
    go("notice", `“${look.label}” removed. Videos already made keep it.`);
  }
  go("error", "Unknown action.");
}

// A post's own choice: shown or not, whatever the settings say, or as the
// settings say. Takes effect when its voice is next recorded.
export async function setPostPresenter(formData: FormData) {
  const { brand, supabase } = await owner();
  const contentId = String(formData.get("content_id") ?? "");
  const choice = String(formData.get("presenter") ?? "");
  const to = `/content/${contentId}`;
  if (!/^[0-9a-f-]{36}$/i.test(contentId)) go("error", "Unknown post.", "/content");
  const value = choice === "on" || choice === "off" ? choice : null;
  const { data, error } = await supabase.from("content_items").update({ presenter: value }).eq("id", contentId).eq("brand_id", brand.id).select("id");
  if (error) go("error", /presenter/.test(error.message) ? "Run migration 0039_presenter_choice.sql in Supabase first." : error.message, to);
  if (!data || data.length === 0) go("error", "That post is no longer there.", to);
  revalidatePath(to);
  go(
    "notice",
    value === "on"
      ? "This post will show you. Press Regenerate voiceover to record it in your voice and make the video again."
      : value === "off"
        ? "This post will not show you. Press Regenerate voiceover to make it again without you."
        : "This post follows the presenter settings.",
    to,
  );
}
