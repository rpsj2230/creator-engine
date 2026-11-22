import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { getActiveBrand, getUser } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import { exchangeCode, type OAuthKind } from "@/lib/social/oauth";

// Completes OAuth: exchanges the code, then stores one (YouTube) or two (Meta:
// Facebook + Instagram) connections with their tokens in Vault.
export async function GET(request: NextRequest, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  const fail = (message: string): never => redirect(`/publish?error=${encodeURIComponent(message)}`);
  if (kind !== "youtube" && kind !== "meta") fail("Unknown connection.");

  const url = request.nextUrl;
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const jar = await cookies();
  const cookie = jar.get("social_oauth")?.value;
  jar.delete("social_oauth");
  if (url.searchParams.get("error")) fail("The connection was declined.");
  if (!code || !state || !cookie) fail("The connection was cancelled or expired.");

  let saved: { state: string; brandId: string; kind: string };
  try {
    saved = JSON.parse(cookie as string);
  } catch {
    fail("Invalid connection state.");
  }
  if (saved!.state !== state || saved!.kind !== kind) fail("Invalid connection state.");

  const brand = await getActiveBrand();
  if (brand.id !== saved!.brandId || brand.role !== "owner") fail("Only the brand owner can connect accounts.");

  const redirectUri = new URL(`/api/social/${kind}/callback`, url.origin).toString();
  let seeds;
  try {
    seeds = await exchangeCode(kind as OAuthKind, code as string, redirectUri);
  } catch (error) {
    fail(`Could not connect: ${error instanceof Error ? error.message : "unknown error"}`);
  }

  const supabase = await createClient();
  const user = await getUser();
  for (const seed of seeds!) {
    const { data: existing } = await supabase
      .from("social_connections")
      .select("id")
      .eq("brand_id", brand.id)
      .eq("platform", seed.platform)
      .maybeSingle();
    let connId: string;
    if (existing) {
      connId = existing.id;
      await supabase.from("social_connections").update({ account_name: seed.accountName, external_id: seed.externalId, enabled: true }).eq("id", connId);
    } else {
      const { data, error } = await supabase
        .from("social_connections")
        .insert({ brand_id: brand.id, platform: seed.platform, account_name: seed.accountName, external_id: seed.externalId, created_by: user.id })
        .select("id")
        .single();
      if (error || !data) fail(error?.message ?? "Could not save the connection.");
      connId = data!.id;
    }
    const { error: secretError } = await supabase.rpc("set_social_secret", { p_conn: connId, p_secret: JSON.stringify(seed.tokens) });
    if (secretError) fail(secretError.message);
  }

  const names = seeds!.map((s) => s.platform).join(" + ");
  redirect(`/publish?notice=${encodeURIComponent(`Connected ${names}.`)}`);
}
