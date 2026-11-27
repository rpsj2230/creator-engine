import { after, NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { recordHeartbeat } from "@/lib/heartbeat";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { topUpEvergreen } from "@/lib/content/evergreen-run";

export const maxDuration = 300;

// Tops up each brand's evergreen bank while AI is available, so there is
// always a reserve of reviewed posts for days when no model can be reached.
// Called twice a week by the evergreen workflow. It answers at once and writes
// in the background (within this function's time limit): a slow AI answer
// can no longer make GitHub give up waiting and report the run as failed.
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  await recordHeartbeat(createAdminClient(), "evergreen", request);

  const admin = createAdminClient();
  // "?brand=<id>" is the owner pressing "Write one more now": one post for that
  // brand, and a notification either way so they know how it ended.
  const only = request.nextUrl.searchParams.get("brand");
  const manual = Boolean(only && /^[0-9a-f-]{36}$/i.test(only));
  let query = admin.from("brands").select("id, name, created_by, ai_paused").eq("ai_paused", false).order("created_at").limit(20);
  if (manual) query = query.eq("id", only as string);
  const { data: brands } = await query;
  // Leave headroom inside the function's time limit; unfinished brands continue next run.
  const deadline = Date.now() + 150_000;
  // The job itself is cut off at 300 seconds; a post under way must be saved before then.
  const hardStop = Date.now() + 255_000;
  after(() => topUpAll(brands ?? [], manual, deadline, hardStop));
  return NextResponse.json({ started_at: new Date().toISOString(), brands: (brands ?? []).length, note: "Writing in the background; results arrive as notifications and in the evergreen bank." }, { status: 202 });
}

async function topUpAll(brands: { id: string; name: string; created_by: string }[], manual: boolean, deadline: number, hardStop: number): Promise<void> {
  const admin = createAdminClient();
  const results: { brand: string; written: number; stopped: string | null }[] = [];
  for (const brand of brands) {
    if (Date.now() > deadline) break;
    const outcome = await topUpEvergreen(brand.id, brand.created_by, { max: manual ? 1 : 2, deadline, hardStop });
    results.push({ brand: brand.name, written: outcome.written.length, stopped: outcome.stopped });
    if (manual) {
      await admin.from("notifications").insert({
        brand_id: brand.id,
        type: "approval",
        title: outcome.written.length > 0 ? `Added to your evergreen bank: ${outcome.written[0]}` : "No evergreen post was added",
        body: outcome.written.length > 0 ? "It was written and passed review, and is now in reserve." : (outcome.stopped ?? "Every pillar already has its reserve, or the draft did not pass review. Try again later.").slice(0, 500),
        link: "/brain/evergreen",
      });
    }
  }
  console.log(`evergreen: ${JSON.stringify(results)}`);
}
