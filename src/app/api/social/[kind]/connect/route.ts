import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { getActiveBrand } from "@/lib/brand";
import { buildAuthUrl, googleConfigured, metaConfigured, type OAuthKind } from "@/lib/social/oauth";

// Starts OAuth for YouTube (Google) or Meta (Facebook Page + Instagram). A
// state value in an httpOnly cookie guards the callback.
export async function GET(request: NextRequest, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  const fail = (message: string): never => redirect(`/publish?error=${encodeURIComponent(message)}`);
  if (kind !== "youtube" && kind !== "meta") fail("Unknown connection.");

  const brand = await getActiveBrand();
  if (brand.role !== "owner") fail("Only the brand owner can connect accounts.");
  if (kind === "youtube" && !googleConfigured()) fail("YouTube is not set up: add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Vercel.");
  if (kind === "meta" && !metaConfigured()) fail("Meta is not set up: add META_APP_ID and META_APP_SECRET in Vercel.");

  const state = randomUUID();
  (await cookies()).set("social_oauth", JSON.stringify({ state, brandId: brand.id, kind }), {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/api/social",
    maxAge: 600,
  });
  const redirectUri = new URL(`/api/social/${kind}/callback`, request.nextUrl.origin).toString();
  redirect(buildAuthUrl(kind as OAuthKind, redirectUri, state));
}
