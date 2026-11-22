import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { produceForItem } from "@/lib/content/run";

export const maxDuration = 300;
const PER_RUN = 3; // a few posts per day keeps AI usage inside the free quotas

// Daily: writes and reviews the next campaign posts that are due within two
// weeks and still waiting for a draft. Nothing is approved here; that stays with the owner.
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  const admin = createAdminClient();
  const today = new Date().toISOString().slice(0, 10);
  const horizon = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
  const { data: due } = await admin
    .from("content_items")
    .select("id, brand_id, title, brands(created_by, ai_paused)")
    .eq("status", "draft")
    .not("campaign_id", "is", null)
    .gte("proposed_date", today)
    .lte("proposed_date", horizon)
    .order("proposed_date")
    .limit(PER_RUN);
  const results = [];
  for (const row of due ?? []) {
    const brand = (Array.isArray(row.brands) ? row.brands[0] : row.brands) as { created_by: string; ai_paused: boolean } | null;
    if (!brand || brand.ai_paused) {
      results.push({ id: row.id, skipped: "AI is paused or brand missing" });
      continue;
    }
    results.push({ id: row.id, title: row.title, ...(await produceForItem(row.id, brand.created_by)) });
  }
  return NextResponse.json({ ran_at: new Date().toISOString(), results });
}
