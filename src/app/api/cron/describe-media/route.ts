import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { describePendingMedia } from "@/lib/media/describe-server";

export const maxDuration = 300;

// Describes and tags images that have no description yet, for every brand,
// without a page being open. "?limit=" sets how many per brand in one call.
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  const admin = createAdminClient();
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
