import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { getActiveBrand } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import { TARGET_COLUMNS, testTarget, type TargetRow } from "@/lib/storage";
import { createBoxFolder, exchangeBoxCode } from "@/lib/storage/box";
import { GB } from "@/lib/storage/keys";

function fail(message: string): never {
  redirect(`/storage?error=${encodeURIComponent(message)}`);
}

// Completes the Box connection: exchanges the code, creates or reuses the app's
// folder, stores the refresh token in Vault, and keeps the target only if a test passes.
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const store = await cookies();
  const raw = store.get("box_oauth")?.value;
  store.set("box_oauth", "", { httpOnly: true, secure: true, sameSite: "lax", path: "/api/box", maxAge: 0 });

  if (params.get("error")) fail(`Box did not connect: ${params.get("error")}`);

  let saved: { state: string; brandId: string } | null = null;
  try {
    saved = raw ? (JSON.parse(raw) as { state: string; brandId: string }) : null;
  } catch {
    saved = null;
  }
  const code = params.get("code");
  if (!code || !saved || params.get("state") !== saved.state) {
    fail("The Box sign-in expired or did not match. Please try again.");
  }

  const brand = await getActiveBrand();
  if (brand.id !== saved.brandId || brand.role !== "owner") {
    fail("Connect Box from the brand that started it, while signed in as its owner.");
  }

  const supabase = await createClient();
  const { data: existing } = await supabase.from("storage_targets").select("id").eq("provider", "box").limit(1);
  if (existing && existing.length > 0) fail("A Box account is already connected. One Box account is allowed.");

  let refreshToken: string;
  let folderId: string;
  try {
    const tokens = await exchangeBoxCode(code!);
    refreshToken = tokens.refreshToken;
    folderId = await createBoxFolder(tokens.accessToken);
  } catch (error) {
    fail(error instanceof Error ? error.message : "Could not connect to Box.");
  }

  const { data: created, error } = await supabase
    .from("storage_targets")
    .insert({
      brand_id: brand.id,
      name: "Box",
      provider: "box",
      endpoint: "https://api.box.com",
      region: "auto",
      bucket: folderId,
      capacity_bytes: 10 * GB,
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
  redirect("/storage?notice=Box%20connected%20and%20tested.");
}
