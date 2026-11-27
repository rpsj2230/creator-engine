import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { setupBrandKit } from "@/lib/brand-kit/setup";

export const maxDuration = 120;

// Completes each brand's kit without anyone opening the app: fills the empty
// parts of the identity from the brand's own details and makes the logo
// versions from its logo. Safe to call again: nothing already set is changed.
// "?preview=1" also returns small pictures of the logo and the versions made.
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  const admin = createAdminClient();
  const { data: brands } = await admin.from("brands").select("id").order("created_at").limit(10);
  const preview = request.nextUrl.searchParams.get("preview") === "1";
  const results = [];
  for (const brand of brands ?? []) results.push(await setupBrandKit(admin, brand.id, { preview }));
  return NextResponse.json({ ran_at: new Date().toISOString(), results });
}
