"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getBrands, getUser } from "@/lib/brand";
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
