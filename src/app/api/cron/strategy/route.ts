import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { createAdminClient, adminConfigured } from "@/lib/supabase/admin";
import { requestProposals } from "@/lib/campaigns/proposals";

export const maxDuration = 300;

// Monthly: each brand with an approved constitution gets fresh campaign suggestions.
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  const admin = createAdminClient();
  const { data: brands } = await admin.from("brands").select("id, created_by, ai_paused");
  const results = [];
  for (const brand of brands ?? []) {
    if (brand.ai_paused) {
      results.push({ brand: brand.id, skipped: "AI is paused" });
      continue;
    }
    const { data: approved } = await admin.from("brand_documents").select("id").eq("brand_id", brand.id).eq("kind", "constitution").eq("status", "approved").maybeSingle();
    if (!approved) {
      results.push({ brand: brand.id, skipped: "no approved constitution" });
      continue;
    }
    results.push({ brand: brand.id, ...(await requestProposals(brand.id, brand.created_by)) });
  }
  return NextResponse.json({ ran_at: new Date().toISOString(), results });
}
