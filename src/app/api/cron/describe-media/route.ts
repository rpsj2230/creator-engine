import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { describePendingMedia } from "@/lib/media/describe-server";
import { describeImage, visionModels } from "@/lib/ai/vision";
import { thumbDataUrl } from "@/lib/media/image-server";
import { fetchAssetBytes } from "@/lib/storage/fetch";

export const maxDuration = 300;

// Describes and tags images that have no description yet, for every brand,
// without a page being open. "?limit=" sets how many per brand in one call.
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  const admin = createAdminClient();
  // "?test=1": look at one of the brand's images and report what a model
  // said, and which models can see, without saving anything.
  if (request.nextUrl.searchParams.get("test") === "1") {
    const { data: brand } = await admin.from("brands").select("id, name, created_by").order("created_at").limit(1).maybeSingle();
    if (!brand) return NextResponse.json({ error: "No brand" }, { status: 404 });
    const { data: image } = await admin.from("media_assets").select("id, title").eq("brand_id", brand.id).eq("kind", "image").order("created_at", { ascending: true }).limit(1).maybeSingle();
    const models = await visionModels(brand.created_by as string);
    if (!image) return NextResponse.json({ brand: brand.name, models, result: "There is no image in the library to look at." });
    const file = await fetchAssetBytes(admin, image.id);
    if (!file) return NextResponse.json({ brand: brand.name, models, result: "The image could not be read from storage." });
    const seen = await describeImage({ ownerId: brand.created_by as string, brandId: brand.id, dataUrl: await thumbDataUrl(file.bytes), kind: "image", filename: image.title });
    return NextResponse.json({ brand: brand.name, image: image.title, models, result: seen });
  }
  const limit = Math.min(20, Math.max(1, Number(request.nextUrl.searchParams.get("limit") ?? 6) || 6));
  const deadline = Date.now() + 240_000;
  const { data: brands } = await admin.from("brands").select("id, ai_paused").eq("ai_paused", false).order("created_at").limit(10);
  const results = [];
  for (const brand of brands ?? []) {
    if (Date.now() > deadline) break;
    results.push(await describePendingMedia(admin, brand.id, { limit, deadline }));
  }
  return NextResponse.json({ ran_at: new Date().toISOString(), results });
}
