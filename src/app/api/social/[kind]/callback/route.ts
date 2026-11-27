import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { getActiveBrand, getUser } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import { recordConnected } from "@/lib/social/health";
import { formatWhen } from "@/lib/social/health-core";
import { exchangeCode, isOAuthKind } from "@/lib/social/oauth";
import { recordAttempt } from "@/lib/social/attempts";
import { PLATFORM_LABEL } from "@/lib/social/core";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";

// The database accepts LinkedIn connections once migration 0029 has run.
const NEEDS_MIGRATION = "LinkedIn connections need a one-time database update: run supabase/migrations/0029_linkedin.sql in Supabase → SQL Editor, then connect again.";

// Completes OAuth: exchanges the code, then stores one (YouTube, LinkedIn) or
// two (Meta: Facebook + Instagram) connections with their tokens in Vault.
export async function GET(request: NextRequest, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  if (!isOAuthKind(kind)) return redirect(`/publish?error=${encodeURIComponent("Unknown connection.")}`);
  // Every outcome is noted for the Channels page and written to the log.
  let brandForNote: string | null = null;
  const fail = async (message: string): Promise<never> => {
    console.error(`connect ${kind}: ${message}`);
    if (brandForNote && adminConfigured()) {
      try {
        await recordAttempt(createAdminClient(), brandForNote, null, kind, { state: "failed", message });
      } catch {
        // Only a note.
      }
    }
    return redirect(`/publish?error=${encodeURIComponent(message)}`);
  };

  const url = request.nextUrl;
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const jar = await cookies();
  const cookie = jar.get("social_oauth")?.value;
  jar.delete("social_oauth");
  // The brand is known from the active session, so a refusal can be noted.
  try {
    brandForNote = (await getActiveBrand()).id;
  } catch {
    brandForNote = null;
  }
  if (url.searchParams.get("error")) {
    const reason = url.searchParams.get("error_description") || url.searchParams.get("error_reason") || url.searchParams.get("error");
    await fail(`The connection was not completed${reason ? `: ${reason.replace(/\+/g, " ").slice(0, 300)}` : "."}`);
  }
  if (!code || !state || !cookie) await fail("The connection was cancelled or expired.");

  let saved: { state: string; brandId: string; kind: string };
  try {
    saved = JSON.parse(cookie as string);
  } catch {
    await fail("Invalid connection state.");
  }
  if (saved!.state !== state || saved!.kind !== kind) await fail("Invalid connection state.");

  const brand = await getActiveBrand();
  if (brand.id !== saved!.brandId || brand.role !== "owner") await fail("Only the brand owner can connect accounts.");

  const redirectUri = new URL(`/api/social/${kind}/callback`, url.origin).toString();
  let seeds;
  try {
    seeds = await exchangeCode(kind, code as string, redirectUri);
  } catch (error) {
    await fail(`Could not connect: ${error instanceof Error ? error.message : "unknown error"}`);
  }

  const supabase = await createClient();
  const user = await getUser();
  let ends = "";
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
      if (error?.code === "23514" && seed.platform === "linkedin") await fail(NEEDS_MIGRATION);
      if (error || !data) await fail(error?.message ?? "Could not save the connection.");
      connId = data!.id;
    }
    const { error: secretError } = await supabase.rpc("set_social_secret", { p_conn: connId, p_secret: JSON.stringify(seed.tokens) });
    if (secretError) await fail(secretError.message);
    // When the sign-in was made, and when the service says it will end
    // (Google does for a project in "Testing", LinkedIn always does), so the
    // owner can be told beforehand and a withdrawn sign-in is noticed.
    if (adminConfigured()) {
      try {
        await recordConnected(createAdminClient(), connId, brand.id, seed.tokens.refreshExpiresAt ?? null);
      } catch {
        // Only a note for reminders; the connection itself is saved.
      }
    }
    if (seed.tokens.refreshExpiresAt) ends = formatWhen(seed.tokens.refreshExpiresAt, brand.timezone);
  }

  const names = seeds!.map((s) => PLATFORM_LABEL[s.platform]).join(" + ");
  const note = kind === "instagram"
    ? " Instagram's access lasts 60 days and the app renews it by itself, so there is nothing to remember."
    : !ends
    ? ""
    : kind === "linkedin"
      ? ` LinkedIn ends every sign-in 60 days after it is made; this one ends on ${ends}. You will be reminded the day before; “Connect again” on this page starts a fresh 60 days.`
      : ` Your Google project is in “Testing”, so Google will end this sign-in on ${ends}. You will be reminded the day before; “Connect again” on this page starts a fresh 7 days.`;
  if (adminConfigured()) {
    try {
      await recordAttempt(createAdminClient(), brand.id, user.id, kind, { state: "connected", message: `Connected ${names}.` });
    } catch {
      // Only a note.
    }
  }
  redirect(`/publish?notice=${encodeURIComponent(`Connected ${names}.${note}`)}`);
}
