import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { enqueue, processQueue } from "@/lib/content/queue";

export const maxDuration = 300;

// Daily safety net: queues planned posts due within 45 days that have no job
// yet (from a campaign or from the idea library), then works through the queue.
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  const admin = createAdminClient();
  const today = new Date().toISOString().slice(0, 10);
  const horizon = new Date(Date.now() + 45 * 86_400_000).toISOString().slice(0, 10);
  const { data: drafts } = await admin
    .from("content_items")
    .select("id, brand_id, generation_jobs(id)")
    .eq("status", "draft")
    .gte("proposed_date", today)
    .lte("proposed_date", horizon)
    .limit(200);
  const unqueued = (drafts ?? []).filter((d) => !(Array.isArray(d.generation_jobs) ? d.generation_jobs.length : d.generation_jobs));
  for (const draft of unqueued) await enqueue(admin, draft.brand_id, [draft.id]);
  const results = await processQueue(2);
  // The open-model writer on GitHub: started once a day, only when a brand has
  // it switched on (it has no GitHub schedule, so it uses no minutes while off).
  let localWriter: string | null = null;
  try {
    const { readWritingMode } = await import("@/lib/content/batch");
    const { data: brands } = await admin.from("brands").select("id").limit(50);
    const on = await Promise.all(((brands ?? []) as { id: string }[]).map((b) => readWritingMode(admin, b.id).then((m) => m.worker === true).catch(() => false)));
    if (on.some(Boolean)) {
      const { startWorkflow } = await import("@/lib/worker-dispatch");
      const started = await startWorkflow("local-writer.yml");
      localWriter = started.started ? "started" : (started.reason ?? "not started");
    }
  } catch (error) {
    localWriter = error instanceof Error ? error.message : "failed";
  }
  return NextResponse.json({ ran_at: new Date().toISOString(), queued: unqueued.length, results, localWriter });
}
