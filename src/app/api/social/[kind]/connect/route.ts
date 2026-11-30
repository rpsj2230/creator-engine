import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { signInMove } from "@/lib/app-addresses-server";
import type { NextRequest } from "next/server";
import { getActiveBrand } from "@/lib/brand";
import { buildAuthUrl, isOAuthKind, KIND_KEYS, KIND_SITE, kindConfigured } from "@/lib/social/oauth";
import { recordAttempt } from "@/lib/social/attempts";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";

// Starts OAuth for YouTube (Google), Meta (Facebook Page + Instagram) or
// LinkedIn (the member's own profile). A state value in an httpOnly cookie
// guards the callback.
export async function GET(request: NextRequest, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  const fail = (message: string): never => redirect(`/publish?error=${encodeURIComponent(message)}`);
  // Only the app's own addresses are registered with the service as return
  // addresses: from anywhere else (a Vercel preview address), start there.
  const move = await signInMove(request.nextUrl);
  if (move) redirect(move);

  if (!isOAuthKind(kind)) return fail("Unknown connection.");

  const brand = await getActiveBrand();
  if (brand.role !== "owner") fail("Only the brand owner can connect accounts.");
  if (!kindConfigured(kind)) fail(`${KIND_SITE[kind]} is not set up: add ${KIND_KEYS[kind].join(" and ")} in Vercel.`);

  const state = randomUUID();
  (await cookies()).set("social_oauth", JSON.stringify({ state, brandId: brand.id, kind }), {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/api/social",
    maxAge: 600,
  });
  const redirectUri = new URL(`/api/social/${kind}/callback`, request.nextUrl.origin).toString();
  // Noted, so that if the service never sends the owner back, Channels says so.
  if (adminConfigured()) {
    try {
      await recordAttempt(createAdminClient(), brand.id, null, kind, { state: "started", message: "" });
    } catch {
      // Only a note; the sign-in goes ahead.
    }
  }
  // Instagram results: asked for when the owner follows the to-do link
  // (?insights=1), and kept on later sign-ins once Instagram has answered.
  let insights = request.nextUrl.searchParams.get("insights") === "1";
  if (!insights && (kind === "meta" || kind === "instagram") && adminConfigured()) {
    const { readResultsStatus } = await import("@/lib/social/results");
    insights = (await readResultsStatus(createAdminClient(), brand.id).catch(() => ({}) as { instagram?: string })).instagram === "ok";
  }
  redirect(buildAuthUrl(kind, redirectUri, state, { insights }));
}
