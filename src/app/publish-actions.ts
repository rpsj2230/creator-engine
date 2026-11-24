"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getActiveBrand } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import { isSocialPlatform, parseTokens } from "@/lib/social/core";
import { forgetConnection } from "@/lib/social/health";
import { revokeGoogleToken } from "@/lib/social/oauth";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";

// Disconnects a social account and deletes its stored tokens (the delete
// trigger removes the Vault secret). A Google sign-in is also revoked at Google.
export async function disconnectSocial(formData: FormData) {
  const platform = String(formData.get("platform"));
  const fail = (message: string): never => redirect(`/publish?error=${encodeURIComponent(message)}`);
  if (!isSocialPlatform(platform)) fail("Unknown platform.");
  const brand = await getActiveBrand();
  if (brand.role !== "owner") fail("Only the brand owner can disconnect accounts.");
  const supabase = await createClient();
  // For YouTube, Google is told first that the app gives its access up, so the
  // tokens stop working there too and not only here.
  let revoked = false;
  if (platform === "youtube" && adminConfigured()) {
    try {
      const admin = createAdminClient();
      const { data: conn } = await admin.from("social_connections").select("id").eq("brand_id", brand.id).eq("platform", "youtube").maybeSingle();
      if (conn) {
        const { data: secret } = await admin.rpc("get_social_secret", { p_conn: conn.id });
        const tokens = parseTokens((secret as string) ?? null);
        if (tokens) revoked = await revokeGoogleToken(tokens.refreshToken ?? tokens.accessToken);
        await forgetConnection(admin, conn.id as string);
      }
    } catch {
      // The connection is deleted below whatever Google answered.
    }
  }
  // The health record of any other channel goes with it.
  if (platform !== "youtube" && adminConfigured()) {
    try {
      const admin = createAdminClient();
      const { data: conn } = await admin.from("social_connections").select("id").eq("brand_id", brand.id).eq("platform", platform).maybeSingle();
      if (conn) await forgetConnection(admin, conn.id as string);
    } catch {
      // The connection is deleted below all the same.
    }
  }
  const { error } = await supabase.from("social_connections").delete().eq("brand_id", brand.id).eq("platform", platform);
  if (error) fail(error.message);
  revalidatePath("/publish");
  redirect(`/publish?notice=${encodeURIComponent(platform === "youtube" ? `Disconnected. The stored sign-in was deleted${revoked ? " and Google was told to end the app's access" : ""}.` : "Disconnected.")}`);
}
