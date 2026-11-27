import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { coverTheme } from "@/lib/brand-kit/covers";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { EMPTY_PUBLIC_SITE, parsePublicSite, publicAppName, operatorName, type PublicSite } from "./public-site-core";

// The values for the public pages are kept as one row of the audit log and
// replaced when the owner saves them in Settings.
const ACTION = "system.public_site";

export async function readPublicSite(admin: SupabaseClient): Promise<PublicSite> {
  const { data } = await admin.from("audit_logs").select("details").eq("action", ACTION).order("id", { ascending: true }).limit(1);
  return parsePublicSite((data?.[0] as { details?: unknown } | undefined)?.details);
}

export async function savePublicSite(admin: SupabaseClient, site: PublicSite, userId: string | null): Promise<void> {
  const { data } = await admin.from("audit_logs").select("id").eq("action", ACTION).order("id", { ascending: true }).limit(1);
  const row = data?.[0] as { id: number } | undefined;
  if (row) await admin.from("audit_logs").update({ details: site, actor_id: userId }).eq("id", row.id);
  else await admin.from("audit_logs").insert({ actor_id: userId, actor_type: userId ? "user" : "system", action: ACTION, entity_type: "app", details: site });
}

// `tile` is the colour behind the logo: the brand's own dark colour, so a
// light logo shows on a light page as well as on a dark one.
export type PublicFacts = { site: PublicSite; appName: string; operator: string; brandName: string | null; hasLogo: boolean; tile: string };

// Everything a public page needs. It never throws: with no database the pages
// still render, with the product's own name.
export async function publicFacts(): Promise<PublicFacts> {
  const empty: PublicFacts = { site: EMPTY_PUBLIC_SITE, appName: publicAppName(EMPTY_PUBLIC_SITE, null), operator: operatorName(EMPTY_PUBLIC_SITE, null), brandName: null, hasLogo: false, tile: "#0b1220" };
  if (!adminConfigured()) return empty;
  try {
    const admin = createAdminClient();
    const [site, { data: brands }] = await Promise.all([readPublicSite(admin), admin.from("brands").select("id, name").order("created_at").limit(1)]);
    const brand = brands?.[0] as { id: string; name: string } | undefined;
    let hasLogo = false;
    let tile = empty.tile;
    if (brand) {
      const { data: kit } = await admin.from("brand_kits").select("logo_asset_id, background_color").eq("brand_id", brand.id).maybeSingle();
      const k = kit as { logo_asset_id?: string | null; background_color?: string | null } | null;
      hasLogo = Boolean(k?.logo_asset_id);
      tile = coverTheme("midnight", { background: k?.background_color ?? null }).bg;
    }
    return { site, appName: publicAppName(site, brand?.name), operator: operatorName(site, brand?.name), brandName: brand?.name ?? null, hasLogo, tile };
  } catch {
    return empty;
  }
}
