import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { recordHeartbeat } from "@/lib/heartbeat";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { probeIfDue } from "@/lib/ai/probe";
import { dueJobs, processQueue, WRITE_AT_ONCE } from "@/lib/content/queue";
import { kickApp } from "@/lib/worker-dispatch";

export const maxDuration = 300;

// Runs due generation jobs. Called every fifteen minutes by the scheduled workflow.
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  await recordHeartbeat(createAdminClient(), "worker", request);
  const started = Date.now();
  // Twice a day every switched-on model is asked a one-word question first,
  // so the router knows which ones answer before it hands them real work.
  let probe = null;
  try {
    probe = await probeIfDue(createAdminClient());
  } catch {
    // Only a refresh of what the router knows; the work goes on without it.
  }
  // The job is cut off at 300 seconds; work under way must be saved before then.
  // Several posts at once; when posts are still due afterwards, the next run
  // starts straight away instead of waiting for the timer.
  const results = await processQueue(WRITE_AT_ONCE * 3, started + 255_000, { atOnce: WRITE_AT_ONCE });
  let continued = false;
  if (results.some((r) => r.outcome === "done" || r.outcome === "failed" || r.outcome.startsWith("waiting"))) {
    const stillDue = await dueJobs(createAdminClient(), 1);
    if (stillDue.length > 0) continued = await kickApp("/api/cron/worker");
  }
  return NextResponse.json({ ran_at: new Date().toISOString(), results, probe, continued });
}
