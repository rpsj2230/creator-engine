"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getActiveBrand, getUser } from "@/lib/brand";
import { BRAND_FONTS } from "@/lib/brand-kit/kit";
import { isMusicPreset, MUSIC_NONE } from "@/lib/media/music";
import { parseIdentity } from "@/lib/brand-kit/identity";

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
  const payload: Record<string, unknown> = {
    brand_id: brand.id,
    ...parsed.data,
    tagline: parsed.data.tagline || null,
    handle: parsed.data.handle || null,
    watermark_enabled: formData.get("watermark_enabled") === "on",
    // Everything in the identity sections, checked and tidied before saving.
    identity: parseIdentity({
      logoOnDarkAssetId: formData.get("id_logo_dark"),
      logoOnLightAssetId: formData.get("id_logo_light"),
      iconAssetId: formData.get("id_icon"),
      secondaryColor: formData.get("id_secondary_on") === "on" ? formData.get("id_secondary") : null,
      neutralColor: formData.get("id_neutral_on") === "on" ? formData.get("id_neutral") : null,
      mission: formData.get("id_mission"),
      audience: formData.get("id_audience"),
      toneWords: formData.get("id_tone"),
      preferredWords: formData.get("id_prefer"),
      avoidWords: formData.get("id_avoid"),
      brandHashtags: formData.get("id_hashtags"),
      signOff: formData.get("id_signoff"),
      imageStyle: formData.get("id_image_style"),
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
  if (skipped.length > 0) {
    const migrations = [...new Set(skipped.map((column) => OPTIONAL_COLUMNS[column]))].join(", ");
    go("notice", `Brand Kit saved, except ${skipped.map((column) => COLUMN_LABEL[column]).join(" and ")}: run migration ${migrations} in Supabase, then save again.`);
  }
  go("notice", "Brand Kit saved. Every new image and video will use it.");
}
