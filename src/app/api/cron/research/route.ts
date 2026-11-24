import { NextResponse, type NextRequest } from "next/server";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { collectForBrand } from "@/lib/research/collect";

export const maxDuration = 300;

// Daily collection for every brand. Vercel Cron calls this with the
// CRON_SECRET; anything else is refused.
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });

  const admin = createAdminClient();
  const { data: brands, error } = await admin.from("brands").select("id, name");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const results = [];
  for (const brand of brands ?? []) {
    try {
      // The technical news the monthly technical campaign draws on.
      try {
        const { ensureTechSources } = await import("@/lib/campaigns/proposals");
        await ensureTechSources(admin, brand.id);
      } catch {
        // Following the technical news is a help, never a reason to stop collecting.
      }
      const result = await collectForBrand(admin, brand.id);
      results.push({ brand: brand.name, ...result });
      if (result.failed > 0) {
        await admin.from("notifications").insert({
          brand_id: brand.id,
          type: "research",
          severity: "warning",
          title: `${result.failed} research source${result.failed === 1 ? "" : "s"} could not be read`,
          body: "Open Research to see which sources failed and why.",
          link: "/brain/research",
        });
      }
    } catch (e) {
      results.push({ brand: brand.name, error: e instanceof Error ? e.message : "Unknown error" });
    }
  }
  return NextResponse.json({ ran_at: new Date().toISOString(), results });
}
