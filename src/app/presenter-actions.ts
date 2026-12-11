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
  PRESENTER_SCOPES,
  PRESENTER_TAG,
  PRESENTER_VOICE_SCOPES,
  redoLook,
  redoPhoto,
  removeLook,
  removePhoto,
  styleKey,
  withLookChange,
  withPhotoChange,
  type PresenterSettings,
} from "@/lib/media/presenter-core";
import { allCoverStyles, coverStyle, withCampaignStyle } from "@/lib/media/cover-style-core";
import {
  AUTO_STYLE,
  everyStyleOff,
  isOwnPicture,
  photoLabel,
  readCampaignStyle,
  readCoverShare,
  readStyleSpec,
  sameStyleAs,
  withCustomStyle,
  withNewPhoto,
  withoutCustomStyle,
  withStyleOn,
  type PhotoResult,
  type StyleResult,
} from "@/lib/media/presenter-settings-core";
import { loadPresenter, updatePresenter } from "@/lib/media/presenter";

// The owner as presenter of their own videos (presenter-core.ts): the
// settings, the looks (clips of the owner in different outfits), the photos
// and styles of the covers that show them, a campaign's cover style and each
// post's own choice. Only the brand owner may change them.

type Db = Awaited<ReturnType<typeof createClient>>;
// Where a result is shown: the page, and the part of it to scroll to.
type Where = { to: string; hash: string };
const SETTINGS: Where = { to: "/settings", hash: "presenter" };
const STYLES: Where = { to: "/settings", hash: "cover-styles" };
const PHOTOS: Where = { to: "/settings", hash: "presenter-photos" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function go(kind: "error" | "notice", message: string, to = "/settings", hash = "presenter"): never {
  redirect(`${to}${to.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(message)}${hash ? `#${hash}` : ""}`);
}
function goTo(where: Where, kind: "error" | "notice", message: string): never {
  go(kind, message, where.to, where.hash);
}

async function owner(where: Where = SETTINGS) {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") goTo(where, "error", "Only the brand owner can change the presenter.");
  return { brand, supabase: await createClient() };
}

async function save(supabase: Db, brandId: string, change: (p: PresenterSettings) => PresenterSettings, where: Where = SETTINGS): Promise<PresenterSettings> {
  try {
    return await updatePresenter(supabase, brandId, change);
  } catch (error) {
    goTo(where, "error", error instanceof Error ? error.message : "The presenter settings could not be saved.");
  }
}

// Starts the presenter workflow at once (the owner asked), for a look or a
// photo to prepare.
async function startWorker(): Promise<void> {
  try {
    const { startPresenterWorker } = await import("@/lib/worker-dispatch");
    await startPresenterWorker();
  } catch {
    // The next lip-sync, or the owner's next look, starts it later.
  }
}

// Marks a file of the owner's as the presenter's (never picked as a scene
// picture), or gives it back to the library.
async function tagPresenter(supabase: Db, brandId: string, assetId: string, on: boolean): Promise<void> {
  const { data } = await supabase.from("media_assets").select("tags").eq("id", assetId).eq("brand_id", brandId).maybeSingle();
  if (!data) return;
  const tags = ((data as { tags?: string[] | null }).tags ?? []).filter((t) => t !== PRESENTER_TAG);
  await supabase.from("media_assets").update({ tags: on ? [...tags, PRESENTER_TAG] : tags }).eq("id", assetId).eq("brand_id", brandId);
}

// Removes the files the presenter worker made for a look or a photo; never
// the original (`keep`) nor any file a person uploaded.
async function removeMade(supabase: Db, brandId: string, ids: (string | null)[], keep: string): Promise<void> {
  const made = [...new Set(ids.filter((id): id is string => Boolean(id) && id !== keep))];
  if (made.length === 0) return;
  const { data: rows } = await supabase.from("media_assets").select("id, storage_path, storage_target_id, external_id, uploaded_by").in("id", made).eq("brand_id", brandId);
  const { removeStored } = await import("@/lib/storage");
  for (const row of (rows ?? []) as { id: string; storage_path: string; storage_target_id: string | null; external_id: string | null; uploaded_by: string | null }[]) {
    if (row.uploaded_by) continue;
    try {
      await removeStored(supabase, brandId, row);
      await supabase.from("media_assets").delete().eq("id", row.id).eq("brand_id", brandId);
    } catch {
      // Left for the storage clean-up.
    }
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
  const coverShare = readCoverShare(formData.get("cover_share"));
  if (!scope || !voiceScope || !corner) go("error", "Choose which videos show you, where your voice is used and the corner.");
  if (enabled && !consent) go("error", "Tick the box to confirm the clips, photos and the recording are of you, then save again.");

  const recording = String(formData.get("voice_asset") ?? "");
  let voiceAssetId: string | null = null;
  if (recording) {
    const { data: asset } = await supabase.from("media_assets").select("id, kind").eq("id", recording).eq("brand_id", brand.id).maybeSingle();
    if (!asset || asset.kind !== "audio") go("error", "That recording is no longer in the Media library. Choose another audio file.");
    voiceAssetId = recording;
  }
  if (enabled && !voiceAssetId) go("error", "Choose the recording of your voice: a presenter video speaks in your cloned voice.");

  const next = await save(supabase, brand.id, (p) => ({ ...p, enabled, consent, scope, voiceScope, corner, coverShare, voiceAssetId }));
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
    await removeMade(supabase, brand.id, [look.hdAssetId, look.dataAssetId, look.wideHdAssetId, look.wideDataAssetId, look.cutoutAssetId, look.stillAssetId], lookId);
    await tagPresenter(supabase, brand.id, lookId, false);
    revalidatePath("/settings");
    go("notice", `“${look.label}” removed. Videos already made keep it.`);
  }
  go("error", "Unknown action.");
}

// ------------------------------------------------------------------ photos

// A photo of the owner from the Media library, for covers: prepared once by
// the presenter worker (the face found, a cut-out made), then it takes turns
// with the looks. The same confirmation as for looks is needed first.
export async function addPresenterPhoto(formData: FormData) {
  const { brand, supabase } = await owner(PHOTOS);
  const assetId = String(formData.get("photo_asset") ?? "");
  if (!UUID.test(assetId)) goTo(PHOTOS, "error", "Choose a photo of yourself from the Media library.");
  const { data: asset } = await supabase.from("media_assets").select("id, kind, title, tags, uploaded_by").eq("id", assetId).eq("brand_id", brand.id).maybeSingle();
  const picture = asset as { id: string; kind: string; title: string | null; tags: string[] | null; uploaded_by: string | null } | null;
  if (!picture || picture.kind !== "image") goTo(PHOTOS, "error", "That photo is no longer in the Media library.");
  if (!isOwnPicture(picture)) goTo(PHOTOS, "error", "That picture was made by the app. Choose a photo of yourself that you uploaded.");
  const label = photoLabel(formData.get("photo_label"), picture.title);

  const check = withNewPhoto(await loadPresenter(supabase, brand.id), { id: assetId.toLowerCase(), label });
  if (!check.ok) goTo(PHOTOS, "error", check.error);
  const outcome: { result: PhotoResult } = { result: check };
  await save(
    supabase,
    brand.id,
    (p) => {
      outcome.result = withNewPhoto(p, { id: assetId.toLowerCase(), label });
      return outcome.result.ok ? outcome.result.settings : p;
    },
    PHOTOS,
  );
  if (!outcome.result.ok) goTo(PHOTOS, "error", outcome.result.error);
  // The photo is now the presenter's: never picked as a scene picture.
  await tagPresenter(supabase, brand.id, assetId, true);
  await startWorker();
  revalidatePath("/settings");
  goTo(PHOTOS, "notice", `Photo “${label}” added. The worker prepares it (finds your face and makes a cut-out); it then takes turns with your looks on covers.`);
}

export async function changePresenterPhoto(formData: FormData) {
  const { brand, supabase } = await owner(PHOTOS);
  const photoId = String(formData.get("photo_id") ?? "").toLowerCase();
  const op = String(formData.get("op") ?? "");
  const current = await loadPresenter(supabase, brand.id);
  const photo = current.photos.find((x) => x.id === photoId);
  if (!photo) goTo(PHOTOS, "error", "That photo is no longer there.");

  if (op === "pause" || op === "resume") {
    await save(supabase, brand.id, (p) => withPhotoChange(p, photoId, { paused: op === "pause" }), PHOTOS);
    revalidatePath("/settings");
    goTo(PHOTOS, "notice", op === "pause" ? `“${photo.label}” is left out of new covers until you resume it.` : `“${photo.label}” takes turns on new covers again.`);
  }
  if (op === "redo") {
    await save(supabase, brand.id, (p) => redoPhoto(p, photoId), PHOTOS);
    await startWorker();
    revalidatePath("/settings");
    goTo(PHOTOS, "notice", `“${photo.label}” will be prepared again. Until then it is left out of new covers.`);
  }
  if (op === "remove") {
    await save(supabase, brand.id, (p) => removePhoto(p, photoId), PHOTOS);
    // The worker's files for the photo go; the photo itself stays in the
    // library, still marked as the presenter's: a photo of the owner is
    // never picked as a scene picture.
    await removeMade(supabase, brand.id, [photo.stillAssetId, photo.cutoutAssetId], photoId);
    revalidatePath("/settings");
    goTo(PHOTOS, "notice", `“${photo.label}” removed. Covers already made keep it.`);
  }
  goTo(PHOTOS, "error", "Unknown action.");
}

// ------------------------------------------------------------------ cover styles

// Adds a cover style (no style_id) or changes one the owner added. Fields:
// style_id, style_name, style_you, style_side, style_words, style_backdrop,
// style_tone, style_keys and style_behind ("on").
export async function saveCoverStyle(formData: FormData) {
  const { brand, supabase } = await owner(STYLES);
  const rawId = formData.get("style_id");
  const input = { id: typeof rawId === "string" && rawId ? rawId : null, name: formData.get("style_name"), spec: readStyleSpec((name) => formData.get(name)) };

  const current = await loadPresenter(supabase, brand.id);
  const check = withCustomStyle(current, input);
  if (!check.ok) goTo(STYLES, "error", check.error);
  const outcome: { result: StyleResult } = { result: check };
  const next = await save(
    supabase,
    brand.id,
    (p) => {
      outcome.result = withCustomStyle(p, input);
      return outcome.result.ok ? outcome.result.settings : p;
    },
    STYLES,
  );
  const saved = outcome.result;
  if (!saved.ok) goTo(STYLES, "error", saved.error);
  revalidatePath("/settings");
  const same = sameStyleAs(allCoverStyles(next), input.spec, saved.key);
  const note = same ? ` It draws the same as “${same}”.` : "";
  goTo(
    STYLES,
    "notice",
    input.id ? `Style “${saved.name}” saved. New covers in it use the change; covers already made keep theirs.${note}` : `Style “${saved.name}” added. It takes turns with the other styles on new covers.${note}`,
  );
}

// Switches a style on or off, or removes one the owner added. Fields: style
// (its key) and op ("on", "off" or "remove").
export async function changeCoverStyle(formData: FormData) {
  const { brand, supabase } = await owner(STYLES);
  const key = styleKey(formData.get("style"));
  const op = String(formData.get("op") ?? "");
  const current = await loadPresenter(supabase, brand.id);
  const style = coverStyle(current, key);
  if (!key || !style) goTo(STYLES, "error", "That style is no longer there.");

  if (op === "on" || op === "off") {
    const next = await save(supabase, brand.id, (p) => withStyleOn(p, key, op === "on") ?? p, STYLES);
    revalidatePath("/settings");
    if (op === "on") goTo(STYLES, "notice", `“${style.name}” is on: it takes turns on new covers.`);
    goTo(
      STYLES,
      "notice",
      everyStyleOff(next)
        ? `“${style.name}” is off. Every style is now off, so covers do not show you until you switch one on.`
        : `“${style.name}” is off: new covers do not use it. Covers already made keep it.`,
    );
  }
  if (op === "remove") {
    if (style.builtIn) goTo(STYLES, "error", "A built-in style cannot be removed. Switch it off instead.");
    await save(supabase, brand.id, (p) => withoutCustomStyle(p, style.key), STYLES);
    revalidatePath("/settings");
    goTo(STYLES, "notice", `Style “${style.name}” removed. Covers already made keep it; campaigns that used it take turns again.`);
  }
  goTo(STYLES, "error", "Unknown action.");
}

// The cover style of every cover in a campaign (the campaign page). Fields:
// campaign_id and style ("auto" or a style that is on).
export async function setCampaignCoverStyle(formData: FormData) {
  const campaignId = String(formData.get("campaign_id") ?? "").toLowerCase();
  if (!UUID.test(campaignId)) go("error", "Unknown campaign.", "/campaigns", "");
  const here: Where = { to: `/campaigns/${campaignId}`, hash: "cover-style" };
  const { brand, supabase } = await owner(here);
  const { data: campaign } = await supabase.from("campaigns").select("id").eq("id", campaignId).eq("brand_id", brand.id).maybeSingle();
  if (!campaign) go("error", "That campaign is no longer there.", "/campaigns", "");

  const current = await loadPresenter(supabase, brand.id);
  if (!current.enabled) goTo(here, "error", "Switch the presenter on in Settings → Presenter first.");
  const value = readCampaignStyle(current, campaignId, formData.get("style"));
  if (!value) goTo(here, "error", "That style is switched off or no longer there. Choose another.");
  await save(supabase, brand.id, (p) => withCampaignStyle(p, campaignId, value), here);
  revalidatePath(here.to);
  if (value === AUTO_STYLE) goTo(here, "notice", "Saved: automatic. The campaign keeps the style its first cover got, or takes the next style in turn if it has no cover yet.");
  goTo(here, "notice", `Saved. Every new cover in this campaign uses “${coverStyle(current, value)?.name ?? value}”; covers already made keep theirs.`);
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
