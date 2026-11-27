import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { getActiveBrand } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import { TARGET_COLUMNS, testTarget, type TargetRow } from "@/lib/storage";
import { accessTokenFor, createFolder, exchangeCode } from "@/lib/storage/drive";
import { GB } from "@/lib/storage/keys";

function fail(message: string): never {
  redirect(`/storage?error=${encodeURIComponent(message)}`);
}

// Completes the connection: exchanges the code, creates the app's folder,
// stores the refresh token in Vault, and keeps the target only if a test passes.
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const store = await cookies();
  const raw = store.get("g_oauth")?.value;
  store.set("g_oauth", "", { httpOnly: true, secure: true, sameSite: "lax", path: "/api/google", maxAge: 0 });

  if (params.get("error")) fail(`Google did not connect: ${params.get("error")}`);

  let saved: { state: string; brandId: string } | null = null;
  try {
    saved = raw ? (JSON.parse(raw) as { state: string; brandId: string }) : null;
  } catch {
    saved = null;
  }
  const code = params.get("code");
  if (!code || !saved || params.get("state") !== saved.state) {
    fail("The Google sign-in expired or did not match. Please try again.");
  }

  const brand = await getActiveBrand();
  if (brand.id !== saved.brandId || brand.role !== "owner") {
    fail("Connect Google Drive from the brand that started it, while signed in as its owner.");
  }

  const supabase = await createClient();
  const { data: existing } = await supabase.from("storage_targets").select("id").eq("provider", "google_drive").limit(1);
  if (existing && existing.length > 0) fail("A Google Drive account is already connected. One Google account is allowed.");

  const redirectUri = new URL("/api/google/callback", request.nextUrl.origin).toString();
  let refreshToken: string;
  let folderId: string;
  try {
    refreshToken = await exchangeCode(code!, redirectUri);
    folderId = await createFolder(await accessTokenFor(refreshToken));
  } catch (error) {
    fail(error instanceof Error ? error.message : "Could not connect to Google Drive.");
  }

  const { data: created, error } = await supabase
    .from("storage_targets")
    .insert({
      brand_id: brand.id,
      name: "Google Drive",
      provider: "google_drive",
      endpoint: "https://www.googleapis.com",
      region: "auto",
      bucket: folderId,
      capacity_bytes: 15 * GB,
      priority: 100,
    })
    .select("id")
    .single();
  if (error || !created) fail(error?.message ?? "Could not save the connection.");

  const { error: secretError } = await supabase.rpc("set_storage_target_secret", {
    p_target: created.id,
    p_secret: JSON.stringify({ refreshToken }),
  });
  if (secretError) {
    await supabase.from("storage_targets").delete().eq("id", created.id);
    fail(`Could not save the connection: ${secretError.message}`);
  }

  const { data: fresh } = await supabase.from("storage_targets").select(TARGET_COLUMNS).eq("id", created.id).single();
  try {
    await testTarget(fresh as unknown as TargetRow);
  } catch (e) {
    await supabase.from("storage_targets").delete().eq("id", created.id);
    fail(`Not saved, because the test failed. ${e instanceof Error ? e.message : ""}`.trim());
  }

  revalidatePath("/storage");
  redirect("/storage?notice=Google%20Drive%20connected%20and%20tested.");
}
