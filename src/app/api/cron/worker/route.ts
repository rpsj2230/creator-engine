import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { recordHeartbeat } from "@/lib/heartbeat";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { processQueue } from "@/lib/content/queue";

export const maxDuration = 300;

// Runs due generation jobs. Called every fifteen minutes by the scheduled workflow.
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  await recordHeartbeat(createAdminClient(), "worker", request);
  // The job is cut off at 300 seconds; work under way must be saved before then.
  const results = await processQueue(2, Date.now() + 255_000);
  return NextResponse.json({ ran_at: new Date().toISOString(), results });
}
