"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getActiveBrand, getUser } from "@/lib/brand";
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

// Asks the service whether a connected account works and may publish, and
// says what it found. Nothing is posted.
export async function testConnectionAction(formData: FormData) {
  const platform = String(formData.get("platform"));
  const back = (kind: "notice" | "error", message: string): never => redirect(`/publish?${kind}=${encodeURIComponent(message)}`);
  if (!isSocialPlatform(platform)) back("error", "Unknown platform.");
  const brand = await getActiveBrand();
  if (brand.role !== "owner") back("error", "Only the brand owner can test the connections.");
  if (!adminConfigured()) back("error", "The server is missing SUPABASE_SECRET_KEY, so the test cannot run.");
  const admin = createAdminClient();
  const { data: conn } = await admin.from("social_connections").select("id, platform, external_id, account_name").eq("brand_id", brand.id).eq("platform", platform).maybeSingle();
  if (!conn) back("error", "That account is not connected.");
  const { testConnection } = await import("@/lib/social/connection-test");
  const result = await testConnection(admin, conn as { id: string; platform: typeof platform & ("youtube" | "facebook" | "instagram" | "linkedin"); external_id: string | null; account_name: string | null });
  back(result.ok ? "notice" : "error", result.text);
}

// Looks for the Instagram account linked to the connected Facebook Page and
// connects it with the Page's sign-in, with no new sign-in.
export async function findInstagramAction() {
  const back = (kind: "notice" | "error", message: string): never => redirect(`/publish?${kind}=${encodeURIComponent(message)}`);
  const brand = await getActiveBrand();
  if (brand.role !== "owner") back("error", "Only the brand owner can connect accounts.");
  if (!adminConfigured()) back("error", "The server is missing SUPABASE_SECRET_KEY.");
  const admin = createAdminClient();
  const { data: page } = await admin.from("social_connections").select("id, external_id, account_name").eq("brand_id", brand.id).eq("platform", "facebook").maybeSingle();
  if (!page?.external_id) back("error", "Connect your Facebook Page first.");
  const { data: secret } = await admin.rpc("get_social_secret", { p_conn: page!.id });
  const tokens = parseTokens((secret as string) ?? null);
  if (!tokens) back("error", "The Facebook connection has no stored sign-in. Press “Connect again” on the Facebook card.");
  const { findPageInstagram } = await import("@/lib/social/connection-test");
  const { found, problem } = await findPageInstagram(page!.external_id as string, tokens!.accessToken);
  if (!found) {
    back(
      "error",
      `No Instagram account came with the Page “${page!.account_name ?? ""}”${problem ? ` (Facebook said: ${problem})` : ""}. Link your Instagram professional account to the Page (Facebook → your Page → Settings → Linked accounts → Instagram), make sure the Meta app has instagram_basic and instagram_content_publish, then press “Connect again” on the Facebook card and tick your Instagram account on Facebook's screens.`,
    );
  }
  const supabase = await createClient();
  const user = await getUser();
  const name = found!.username ? `@${found!.username}` : (page!.account_name ?? "Instagram");
  const { data: existing } = await supabase.from("social_connections").select("id").eq("brand_id", brand.id).eq("platform", "instagram").maybeSingle();
  let connId = existing?.id as string | undefined;
  if (connId) {
    await supabase.from("social_connections").update({ account_name: name, external_id: found!.id, enabled: true }).eq("id", connId);
  } else {
    const { data, error } = await supabase.from("social_connections").insert({ brand_id: brand.id, platform: "instagram", account_name: name, external_id: found!.id, created_by: user.id }).select("id").single();
    if (error || !data) back("error", error?.message ?? "Could not save the Instagram connection.");
    connId = data!.id as string;
  }
  // The Page's sign-in is the Instagram account's sign-in when it is reached through the Page.
  const { error: secretError } = await supabase.rpc("set_social_secret", { p_conn: connId, p_secret: JSON.stringify({ accessToken: tokens!.accessToken, expiresAt: tokens!.expiresAt }) });
  if (secretError) back("error", secretError.message);
  revalidatePath("/publish");
  back("notice", `Instagram ${name} is connected through your Facebook Page. Press “Test” beside it to check that it may publish.`);
}
