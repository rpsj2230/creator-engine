import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { signInMove } from "@/lib/app-addresses-server";
import type { NextRequest } from "next/server";
import { getActiveBrand } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import { buildAuthUrl } from "@/lib/storage/drive-core";
import { googleOAuthConfig } from "@/lib/storage/drive";

// Starts Google's consent screen for the brand's owner. The state value guards
// against forged callbacks.
export async function GET(request: NextRequest) {
  function fail(message: string): never {
    redirect(`/storage?error=${encodeURIComponent(message)}`);
  }
  // Only the app's own addresses are registered with the service as return
  // addresses: from anywhere else (a Vercel preview address), start there.
  const move = await signInMove(request.nextUrl);
  if (move) redirect(move);

  const brand = await getActiveBrand();
  if (brand.role !== "owner") fail("Only the brand owner can connect Google Drive.");

  let clientId = "";
  try {
    clientId = googleOAuthConfig().clientId;
  } catch (error) {
    fail(error instanceof Error ? error.message : "Google Drive is not set up.");
  }

  const supabase = await createClient();
  const { data: existing } = await supabase.from("storage_targets").select("id").eq("provider", "google_drive").limit(1);
  if (existing && existing.length > 0) fail("A Google Drive account is already connected. One Google account is allowed.");

  const state = randomUUID();
  (await cookies()).set("g_oauth", JSON.stringify({ state, brandId: brand.id }), {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/api/google",
    maxAge: 600,
  });
  const redirectUri = new URL("/api/google/callback", request.nextUrl.origin).toString();
  redirect(buildAuthUrl({ clientId, redirectUri, state }));
}
