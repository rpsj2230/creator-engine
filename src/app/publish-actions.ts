"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getActiveBrand } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import { isSocialPlatform } from "@/lib/social/core";

// Disconnects a social account and deletes its stored tokens (the delete
// trigger removes the Vault secret).
export async function disconnectSocial(formData: FormData) {
  const platform = String(formData.get("platform"));
  const fail = (message: string): never => redirect(`/publish?error=${encodeURIComponent(message)}`);
  if (!isSocialPlatform(platform)) fail("Unknown platform.");
  const brand = await getActiveBrand();
  if (brand.role !== "owner") fail("Only the brand owner can disconnect accounts.");
  const supabase = await createClient();
  const { error } = await supabase.from("social_connections").delete().eq("brand_id", brand.id).eq("platform", platform);
  if (error) fail(error.message);
  revalidatePath("/publish");
  redirect(`/publish?notice=${encodeURIComponent("Disconnected.")}`);
}
