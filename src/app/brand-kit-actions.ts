"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getActiveBrand, getUser } from "@/lib/brand";
import { BRAND_FONTS } from "@/lib/brand-kit/kit";

function go(kind: "error" | "notice", message: string): never {
  redirect(`/brain/kit?${kind}=${encodeURIComponent(message)}`);
}

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a 6-digit hex colour.");
const optId = z.preprocess((v) => (v === "" || v == null ? null : v), z.string().uuid().nullable());

const kitInput = z.object({
  logo_asset_id: optId,
  watermark_asset_id: optId,
  cover_asset_id: optId,
  avatar_asset_id: optId,
  music_asset_id: optId,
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
    updated_by: user.id,
    updated_at: new Date().toISOString(),
  };
  let { error } = await supabase.from("brand_kits").upsert(payload, { onConflict: "brand_id" });
  // The avatar column needs migration 0015; save the rest if it is not applied yet.
  if (error && (error.code === "PGRST204" || /avatar_asset_id/.test(error.message))) {
    delete payload.avatar_asset_id;
    ({ error } = await supabase.from("brand_kits").upsert(payload, { onConflict: "brand_id" }));
    if (!error) go("notice", "Brand Kit saved. To set a profile avatar, run migration 0015 in Supabase.");
  }
  // The music column needs migration 0021; save the rest if it is not applied yet.
  if (error && (error.code === "PGRST204" || /music_asset_id/.test(error.message))) {
    delete payload.music_asset_id;
    ({ error } = await supabase.from("brand_kits").upsert(payload, { onConflict: "brand_id" }));
    if (!error) go("notice", "Brand Kit saved. To set background music, run migration 0021 in Supabase.");
  }
  if (error) go("error", error.message);
  revalidatePath("/brain/kit");
  go("notice", "Brand Kit saved. Every new image and video will use it.");
}
