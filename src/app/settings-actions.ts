"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getActiveBrand, getBrands, getUser } from "@/lib/brand";
import { appAnswersAt, normalizeAppUrl } from "@/lib/app-url";

function go(kind: "error" | "notice", message: string): never {
  redirect(`/settings?${kind}=${encodeURIComponent(message)}`);
}

export async function saveAppUrl(formData: FormData) {
  const user = await getUser();
  const brands = await getBrands();
  if (!brands.some((b) => b.role === "owner")) go("error", "Only a brand owner can change the app's address.");

  let origin: string;
  try {
    origin = normalizeAppUrl(String(formData.get("app_url") ?? ""));
  } catch (error) {
    go("error", error instanceof Error ? error.message : "Enter a valid address.");
  }
  const check = await appAnswersAt(origin);
  if (!check.ok) go("error", `Not saved. ${check.reason}`);

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("app_settings")
    .update({ app_url: origin, updated_by: user.id, updated_at: new Date().toISOString() })
    .eq("id", true)
    .select("app_url");
  if (error) go("error", error.message);
  if (!data || data.length === 0) go("error", "The address could not be saved. You may not have permission.");
  revalidatePath("/settings");
  go("notice", `Saved. The app's address is now ${origin}.`);
}

const LANGUAGES = ["English", "Hindi", "Hinglish"] as const;

// Lets the owner edit the active brand's basics, including its primary language.
export async function updateBrandSettings(formData: FormData) {
  const user = await getUser();
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go("error", "Only the brand owner can change these settings.");

  const name = String(formData.get("name") ?? "").trim();
  if (name.length < 2 || name.length > 80) go("error", "Give the brand a name of 2 to 80 characters.");
  const primary = String(formData.get("primary_language") ?? "").trim();
  if (!LANGUAGES.includes(primary as (typeof LANGUAGES)[number])) go("error", "Choose a valid primary language.");
  const chosen = formData.getAll("languages").map(String).filter((l) => LANGUAGES.includes(l as (typeof LANGUAGES)[number]));
  // The primary language is always one of the brand's languages.
  const languages = [...new Set([primary, ...chosen])];
  const timezone = String(formData.get("timezone") ?? brand.timezone).trim().slice(0, 64) || "Asia/Singapore";

  const supabase = await createClient();
  const { error } = await supabase
    .from("brands")
    .update({ name, primary_language: primary, languages, timezone })
    .eq("id", brand.id);
  if (error) go("error", error.message);

  // Keep the Brand Kit's default voice in step with the primary language.
  if (primary === "Hindi") {
    await supabase
      .from("brand_kits")
      .upsert({ brand_id: brand.id, voice_locale: "hi-IN", voice_name: "hi-IN-SwaraNeural", updated_by: user.id, updated_at: new Date().toISOString() }, { onConflict: "brand_id" })
      .select("brand_id");
  } else {
    // A warm, natural English voice (it also speaks Hindi, so per-video Hindi
    // switches keep the same voice identity).
    await supabase
      .from("brand_kits")
      .upsert({ brand_id: brand.id, voice_locale: "en-US", voice_name: "en-US-AvaMultilingualNeural", updated_by: user.id, updated_at: new Date().toISOString() }, { onConflict: "brand_id" })
      .select("brand_id");
  }

  revalidatePath("/", "layout");
  go("notice", `Saved. ${brand.name === name ? "" : "Renamed. "}Primary language is now ${primary}.`);
}
