import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { signInMove } from "@/lib/app-addresses-server";
import type { NextRequest } from "next/server";
import { getActiveBrand } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import { buildBoxAuthUrl } from "@/lib/storage/box-core";
import { boxOAuthConfig } from "@/lib/storage/box";

// Starts Box's consent screen for the brand's owner. The state value guards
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
  if (brand.role !== "owner") fail("Only the brand owner can connect Box.");

  let clientId = "";
  try {
    clientId = boxOAuthConfig().clientId;
  } catch (error) {
    fail(error instanceof Error ? error.message : "Box is not set up.");
  }

  const supabase = await createClient();
  const { data: existing } = await supabase.from("storage_targets").select("id").eq("provider", "box").limit(1);
  if (existing && existing.length > 0) fail("A Box account is already connected. One Box account is allowed.");

  const state = randomUUID();
  (await cookies()).set("box_oauth", JSON.stringify({ state, brandId: brand.id }), {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/api/box",
    maxAge: 600,
  });
  const redirectUri = new URL("/api/box/callback", request.nextUrl.origin).toString();
  redirect(buildBoxAuthUrl({ clientId, redirectUri, state }));
}
