"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getActiveBrand, getUser } from "@/lib/brand";
import { BRAND_FONTS } from "@/lib/brand-kit/kit";
import { isMusicPreset, MUSIC_NONE } from "@/lib/media/music";
import { parseIdentity } from "@/lib/brand-kit/identity";
import { KIT_ASSET_FIELDS, KIT_ASSET_LABEL, replacedNote, settleChoice, settleKitAssets } from "@/lib/brand-kit/kit-assets";

function go(kind: "error" | "notice", message: string): never {
  redirect(`/brain/kit?${kind}=${encodeURIComponent(message)}`);
}

// Columns added after the first Brand Kit migration, and the migration each needs.
const OPTIONAL_COLUMNS: Record<string, string> = { avatar_asset_id: "0015", music_asset_id: "0021", music_preset: "0023", identity: "0028" };
const COLUMN_LABEL: Record<string, string> = { avatar_asset_id: "the profile avatar", music_asset_id: "the uploaded music track", music_preset: "the built-in music choice", identity: "the brand identity (logo variants, voice, hashtags and the rest)" };

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a 6-digit hex colour.");
const optId = z.preprocess((v) => (v === "" || v == null ? null : v), z.string().uuid().nullable());

const kitInput = z.object({
  logo_asset_id: optId,
  watermark_asset_id: optId,
  cover_asset_id: optId,
  avatar_asset_id: optId,
  music_asset_id: optId,
  music_preset: z.preprocess((v) => (v === "" || v == null ? MUSIC_NONE : v), z.string().refine(isMusicPreset, "Unknown music track.")),
  primary_color: hex,
  accent_color: hex,
  background_color: hex,
  text_color: hex,
  heading_font: z.string().refine((f) => BRAND_FONTS.includes(f), "Unknown font."),
  body_font: z.string().refine((f) => BRAND_FONTS.includes(f), "Unknown font."),
  watermark_position: z.enum(["top_left", "top_right", "bottom_left", "bottom_right"]),
  watermark_opacity: z.coerce.number().min(0).max(1),
  watermark_scale: z.coerce.number().min(0.02).max(0.5),
  watermark_margin: z.coerce.number().min(0).max(0.2),
  tagline: z.string().trim().max(200).optional(),
  handle: z.string().trim().max(60).optional(),
});

export async function saveBrandKit(formData: FormData) {
  const raw = Object.fromEntries(formData);
  const parsed = kitInput.safeParse({ ...raw, watermark_enabled: undefined });
  if (!parsed.success) go("error", parsed.error.issues[0].message);
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go("error", "Only the brand owner can change the Brand Kit.");
  const user = await getUser();
  const supabase = await createClient();
  // The voice is chosen in Settings, not on this form; it is carried over so
  // that saving the Brand Kit does not reset it.
  const { data: before } = await supabase.from("brand_kits").select("*").eq("brand_id", brand.id).maybeSingle();
  const kept = parseIdentity((before as { identity?: unknown } | null)?.identity);
  const stored = (before ?? {}) as Record<string, string | null | undefined>;

  // Every picture and track the form names must still be in this brand's
  // Media library. One replaced while the page was open gives way to the
  // kit's current choice, so the save never fails on it.
  const logoVariants = { logoOnDarkAssetId: formData.get("id_logo_dark"), logoOnLightAssetId: formData.get("id_logo_light"), iconAssetId: formData.get("id_icon") };
  const named = [
    ...KIT_ASSET_FIELDS.flatMap((field) => [parsed.data[field], stored[field]]),
    ...Object.values(logoVariants),
    kept.logoOnDarkAssetId,
    kept.logoOnLightAssetId,
    kept.iconAssetId,
  ].filter((id): id is string => typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id));
  const { data: present } = named.length ? await supabase.from("media_assets").select("id").eq("brand_id", brand.id).in("id", [...new Set(named)]) : { data: [] };
  const existing = new Set(((present ?? []) as { id: string }[]).map((row) => row.id));
  const exists = (id: string) => existing.has(id);
  const assets = settleKitAssets(parsed.data, stored, exists);
  const replaced: string[] = assets.replaced.map((field) => KIT_ASSET_LABEL[field]);
  const variant = (key: keyof typeof logoVariants, label: string): string | null => {
    const raw = logoVariants[key];
    const settled = settleChoice(typeof raw === "string" ? raw : null, kept[key], exists);
    if (settled.replaced) replaced.push(label);
    return settled.value;
  };

  const payload: Record<string, unknown> = {
    brand_id: brand.id,
    ...parsed.data,
    ...assets.values,
    tagline: parsed.data.tagline || null,
    handle: parsed.data.handle || null,
    watermark_enabled: formData.get("watermark_enabled") === "on",
    // Everything in the identity sections, checked and tidied before saving.
    identity: parseIdentity({
      logoOnDarkAssetId: variant("logoOnDarkAssetId", "the logo for dark backgrounds"),
      logoOnLightAssetId: variant("logoOnLightAssetId", "the logo for light backgrounds"),
      iconAssetId: variant("iconAssetId", "the logo icon"),
      secondaryColor: formData.get("id_secondary_on") === "on" ? formData.get("id_secondary") : null,
      neutralColor: formData.get("id_neutral_on") === "on" ? formData.get("id_neutral") : null,
      mission: formData.get("id_mission"),
      audience: formData.get("id_audience"),
      toneWords: formData.get("id_tone"),
      preferredWords: formData.get("id_prefer"),
      avoidWords: formData.get("id_avoid"),
      wordSwaps: formData.get("id_swaps"),
      brandHashtags: formData.get("id_hashtags"),
      signOff: formData.get("id_signoff"),
      imageStyle: formData.get("id_image_style"),
      visualRules: formData.get("id_visual_rules"),
      blockedVisuals: formData.get("id_blocked_visuals"),
      builtInVoice: kept.builtInVoice,
      builtInVoiceHindi: kept.builtInVoiceHindi,
      ownVoiceAssetId: kept.ownVoiceAssetId,
      profiles: {
        youtube: formData.get("id_p_youtube"),
        instagram: formData.get("id_p_instagram"),
        facebook: formData.get("id_p_facebook"),
        linkedin: formData.get("id_p_linkedin"),
        x: formData.get("id_p_x"),
        whatsapp: formData.get("id_p_whatsapp"),
        website: formData.get("id_p_website"),
      },
      copyrightLine: formData.get("id_copyright"),
      disclaimer: formData.get("id_disclaimer"),
    }),
    updated_by: user.id,
    updated_at: new Date().toISOString(),
  };
  // Newer columns arrive with later migrations. If one is not in the database
  // yet, save everything else and say which migration unlocks the rest.
  const skipped: string[] = [];
  let error: { code?: string; message: string } | null = null;
  for (let attempt = 0; attempt <= Object.keys(OPTIONAL_COLUMNS).length; attempt++) {
    ({ error } = await supabase.from("brand_kits").upsert(payload, { onConflict: "brand_id" }));
    if (!error) break;
    // Only a "column does not exist" error is skipped; anything else is real.
    if (error.code !== "PGRST204" && error.code !== "42703") break;
    const message = error.message;
    const missing = Object.keys(OPTIONAL_COLUMNS).find((column) => column in payload && message.includes(column));
    if (!missing) break;
    delete payload[missing];
    skipped.push(missing);
  }
  if (error) go("error", error.message);
  revalidatePath("/brain/kit");
  const note = replacedNote(replaced);
  if (skipped.length > 0) {
    const migrations = [...new Set(skipped.map((column) => OPTIONAL_COLUMNS[column]))].join(", ");
    go("notice", `Brand Kit saved, except ${skipped.map((column) => COLUMN_LABEL[column]).join(" and ")}: run migration ${migrations} in Supabase, then save again.${note}`);
  }
  go("notice", `Brand Kit saved. Every new image and video will use it.${note}`);
}

// ------------------------------------------------------------------ fill it in for me
export type AutofillResult = { ok: true; filled: string[] } | { ok: false; error: string };

// Fills every empty part of the brand identity from what the brand already
// has (its name, handle, pillars and colours). Nothing the owner wrote is
// replaced, and no AI is involved.
export async function autofillBrandKit(): Promise<AutofillResult> {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") return { ok: false, error: "Only the brand owner can change the Brand Kit." };
  const user = await getUser();
  const supabase = await createClient();
  const [{ data: kit, error: kitError }, { data: pillars }] = await Promise.all([
    supabase.from("brand_kits").select("*").eq("brand_id", brand.id).maybeSingle(),
    supabase.from("content_pillars").select("name").eq("brand_id", brand.id).limit(20),
  ]);
  if (kitError) return { ok: false, error: kitError.message };
  const { suggestIdentity, fillMissing } = await import("@/lib/brand-kit/suggest");
  const suggestion = suggestIdentity({
    brandName: brand.name,
    handle: (kit?.handle as string | null) ?? null,
    pillars: (pillars ?? []).map((p) => String(p.name)),
    background: (kit?.background_color as string | undefined) ?? "#04050c",
    accent: (kit?.accent_color as string | undefined) ?? "#38bdf8",
    text: (kit?.text_color as string | undefined) ?? "#ffffff",
    year: new Date().getFullYear(),
  });
  const { identity, filled } = fillMissing(parseIdentity(kit?.identity), suggestion);
  if (filled.length === 0) return { ok: true, filled };
  const { error } = await supabase.from("brand_kits").upsert({ brand_id: brand.id, identity, updated_by: user.id, updated_at: new Date().toISOString() }, { onConflict: "brand_id" });
  if (error) return { ok: false, error: error.code === "PGRST204" || /identity/.test(error.message) ? "Run migration 0028_brand_identity.sql in Supabase first." : error.message };
  revalidatePath("/brain/kit");
  return { ok: true, filled };
}

const VARIANT_FIELD = { onDark: "logoOnDarkAssetId", onLight: "logoOnLightAssetId", icon: "iconAssetId" } as const;
const VARIANT_TITLE = { onDark: "Logo for dark backgrounds", onLight: "Logo for light backgrounds", icon: "Logo icon (square)" } as const;

// Sets one logo version: either an existing image in the library, or a new PNG
// drawn in the browser from the owner's own logo, which is stored first.
export async function saveLogoVariant(input: { kind: keyof typeof VARIANT_FIELD; assetId?: string; png?: string }): Promise<{ ok: true } | { ok: false; error: string }> {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") return { ok: false, error: "Only the brand owner can change the Brand Kit." };
  if (!(input.kind in VARIANT_FIELD)) return { ok: false, error: "Unknown logo version." };
  const user = await getUser();
  const supabase = await createClient();

  let assetId = input.assetId ?? null;
  if (assetId) {
    const { data: asset } = await supabase.from("media_assets").select("id, kind").eq("id", assetId).eq("brand_id", brand.id).maybeSingle();
    if (!asset || asset.kind !== "image") return { ok: false, error: "That image is not in your library." };
  } else {
    const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(input.png ?? "");
    if (!match) return { ok: false, error: "The logo version could not be read." };
    const bytes = Buffer.from(match[1], "base64");
    if (bytes.length < 200 || bytes.length > 900_000) return { ok: false, error: "The logo version is too large to save." };
    const path = `${brand.id}/brand-kit/logo-${input.kind}-${Date.now()}.png`;
    const { error: uploadError } = await supabase.storage.from("media").upload(path, bytes, { contentType: "image/png", upsert: false });
    if (uploadError) return { ok: false, error: uploadError.message };
    const { data: created, error: insertError } = await supabase
      .from("media_assets")
      .insert({ brand_id: brand.id, kind: "image", title: `${VARIANT_TITLE[input.kind]} (made from your logo)`, storage_path: path, storage_target_id: null, mime_type: "image/png", size_bytes: bytes.length, tags: ["brand-kit", "logo"], uploaded_by: user.id })
      .select("id")
      .single();
    if (insertError || !created) return { ok: false, error: insertError?.message ?? "Could not save the logo version." };
    assetId = created.id as string;
  }

  const { data: kit } = await supabase.from("brand_kits").select("identity").eq("brand_id", brand.id).maybeSingle();
  const identity = { ...parseIdentity((kit as { identity?: unknown } | null)?.identity), [VARIANT_FIELD[input.kind]]: assetId };
  const { error } = await supabase.from("brand_kits").upsert({ brand_id: brand.id, identity, updated_by: user.id, updated_at: new Date().toISOString() }, { onConflict: "brand_id" });
  if (error) return { ok: false, error: error.code === "PGRST204" || /identity/.test(error.message) ? "Run migration 0028_brand_identity.sql in Supabase first." : error.message };
  revalidatePath("/brain/kit");
  return { ok: true };
}


// Saves the design and the words of the channel covers. The covers are drawn
// again from these and the Brand Kit each time they are shown or downloaded.
export async function saveCovers(formData: FormData) {
  const back = (kind: "notice" | "error", message: string): never => redirect(`/brain/kit/covers?${kind}=${encodeURIComponent(message)}`);
  const brand = await getActiveBrand();
  if (brand.role !== "owner") back("error", "Only the brand owner can change the covers.");
  const { adminConfigured, createAdminClient } = await import("@/lib/supabase/admin");
  if (!adminConfigured()) back("error", "The server is missing SUPABASE_SECRET_KEY, so this cannot be saved yet.");
  const { parseCoverSettings } = await import("@/lib/brand-kit/covers");
  const { saveCoverSettings } = await import("@/lib/brand-kit/cover-data");
  const user = await getUser();
  const settings = parseCoverSettings({ style: formData.get("style"), line: formData.get("line"), topics: [formData.get("topic_1"), formData.get("topic_2"), formData.get("topic_3")], note: formData.get("note") });
  await saveCoverSettings(createAdminClient(), brand.id, settings, user.id);
  revalidatePath("/brain/kit", "layout");
  back("notice", "Saved. The covers below are drawn again with it. Press “Keep them again” to update the set in your Brand Kit.");
}

// Keeps the drawn covers in the Brand Kit: every size goes into the Media
// library as part of the kit, and the kit's cover (and, when it has none of
// the owner's own, its profile picture) points at them.
export async function keepCovers() {
  const back = (kind: "notice" | "error", message: string): never => redirect(`/brain/kit/covers?${kind}=${encodeURIComponent(message)}`);
  const brand = await getActiveBrand();
  if (brand.role !== "owner") back("error", "Only the brand owner can keep the covers in the Brand Kit.");
  const { adminConfigured, createAdminClient } = await import("@/lib/supabase/admin");
  if (!adminConfigured()) back("error", "The server is missing SUPABASE_SECRET_KEY, so the covers cannot be kept yet.");
  const { keepCoversInKit } = await import("@/lib/brand-kit/cover-data");
  const user = await getUser();
  let result;
  try {
    result = await keepCoversInKit(createAdminClient(), { id: brand.id, name: brand.name }, user.id);
  } catch (error) {
    back("error", `The covers could not be kept: ${error instanceof Error ? error.message : "unknown error"}`);
  }
  revalidatePath("/brain", "layout");
  back(
    "notice",
    `${result!.kept} cover images are now kept in your Brand Kit and in the Media library. The kit's “Cover / banner” is the YouTube banner. ${
      result!.avatarSet ? "Its profile picture is the drawn one." : "Its profile picture was left as it is, because you chose that one yourself; pick the drawn one in the Brand Kit if you prefer it."
    }`,
  );
}

// ------------------------------------------------------------------ profile texts
const profilesBack = (kind: "notice" | "error", message: string): never => redirect(`/brain/kit/covers?${kind}=${encodeURIComponent(message)}#profiles`);

// Saves the profile texts as the owner edited them.
export async function saveProfiles(formData: FormData) {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") profilesBack("error", "Only the brand owner can change the profile texts.");
  const { adminConfigured, createAdminClient } = await import("@/lib/supabase/admin");
  if (!adminConfigured()) profilesBack("error", "The server is missing SUPABASE_SECRET_KEY, so this cannot be saved yet.");
  const { PROFILE_FIELDS, parseProfiles } = await import("@/lib/brand-kit/profiles");
  const { saveProfileTexts } = await import("@/lib/brand-kit/profile-data");
  const user = await getUser();
  const texts = parseProfiles(Object.fromEntries(PROFILE_FIELDS.map((field) => [field.key, String(formData.get(field.key) ?? "")])));
  await saveProfileTexts(createAdminClient(), brand.id, { texts, by: "owner" }, user.id);
  revalidatePath("/brain/kit", "layout");
  profilesBack("notice", "Profile texts saved.");
}

// Writes the profile texts again: assembled from the Brand Kit, or drafted by
// the brand's writer and checked. Either way they replace the saved ones.
export async function writeProfiles(formData: FormData) {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") profilesBack("error", "Only the brand owner can change the profile texts.");
  const { adminConfigured, createAdminClient } = await import("@/lib/supabase/admin");
  if (!adminConfigured()) profilesBack("error", "The server is missing SUPABASE_SECRET_KEY, so this cannot be done yet.");
  const { draftProfiles, profilesFromKit, saveProfileTexts } = await import("@/lib/brand-kit/profile-data");
  const user = await getUser();
  const supabase = await createClient();
  const admin = createAdminClient();
  const target = { id: brand.id, name: brand.name };
  if (formData.get("how") === "writer") {
    // The writer can take a minute or two: it works in the background and the
    // page shows its progress and updates itself.
    const { startAiTask } = await import("@/lib/ai-task");
    const { started } = await startAiTask(admin, {
      brandId: brand.id,
      userId: user.id,
      kind: "profile_texts",
      link: "/brain/kit/covers#profiles",
      work: async () => {
        const draft = await draftProfiles(admin, admin, target, user.id);
        await saveProfileTexts(admin, brand.id, { texts: draft.texts, by: draft.by, model: draft.model }, user.id);
        return { ok: true, message: draft.by === "writer" ? `Your writer drafted the profile texts${draft.model ? ` (${draft.model})` : ""}. Read them before using them. ${draft.note}`.trim() : draft.note || "The profile texts were written from your Brand Kit." };
      },
    });
    profilesBack("notice", started ? "Your writer is drafting the profile texts now; this page updates by itself when they are ready." : "Your writer is already drafting the profile texts; this page updates by itself.");
  }
  await saveProfileTexts(admin, brand.id, { texts: await profilesFromKit(supabase, admin, target), by: "kit" }, user.id);
  revalidatePath("/brain/kit", "layout");
  profilesBack("notice", "The profile texts were written again from your Brand Kit.");
}
