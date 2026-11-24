import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { topUpEvergreen } from "@/lib/content/evergreen-run";

export const maxDuration = 300;

// Tops up each brand's evergreen bank while AI is available, so there is
// always a reserve of reviewed posts for days when no model can be reached.
// Called twice a week by the evergreen workflow.
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });

  const admin = createAdminClient();
  const { data: brands } = await admin.from("brands").select("id, name, created_by, ai_paused").eq("ai_paused", false).order("created_at").limit(20);
  // Leave headroom inside the function's time limit; unfinished brands continue next run.
  const deadline = Date.now() + 220_000;
  const results: { brand: string; written: number; stopped: string | null }[] = [];
  for (const brand of brands ?? []) {
    if (Date.now() > deadline) break;
    const outcome = await topUpEvergreen(brand.id, brand.created_by, { max: 2, deadline });
    results.push({ brand: brand.name, written: outcome.written.length, stopped: outcome.stopped });
  }
  return NextResponse.json({ ran_at: new Date().toISOString(), results });
}
