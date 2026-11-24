import { NextResponse, type NextRequest } from "next/server";
import { parseIdentity } from "@/lib/brand-kit/identity";
import { fetchAssetBytes } from "@/lib/storage/fetch";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 30;

// The brand's logo, for the public home page: the square icon from the Brand
// Kit when there is one, otherwise the logo. A logo is public by nature; no
// other file can be reached through this address.
export async function GET(request: NextRequest) {
  const fallback = () => NextResponse.redirect(new URL("/icon.png", request.nextUrl.origin), { status: 302 });
  if (!adminConfigured()) return fallback();
  try {
    const admin = createAdminClient();
    const { data: brands } = await admin.from("brands").select("id").order("created_at").limit(1);
    const brandId = (brands?.[0] as { id: string } | undefined)?.id;
    if (!brandId) return fallback();
    const { data: kit } = await admin.from("brand_kits").select("*").eq("brand_id", brandId).maybeSingle();
    const identity = parseIdentity((kit as { identity?: unknown } | null)?.identity);
    const assetId = identity.iconAssetId ?? ((kit as { logo_asset_id?: string | null } | null)?.logo_asset_id ?? null);
    if (!assetId) return fallback();
    const file = await fetchAssetBytes(admin, assetId);
    if (!file || !/^image\//.test(file.mime)) return fallback();
    return new NextResponse(Buffer.from(file.bytes), { headers: { "Content-Type": file.mime, "Cache-Control": "public, max-age=3600" } });
  } catch {
    return fallback();
  }
}
