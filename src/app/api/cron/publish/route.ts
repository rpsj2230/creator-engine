import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { recordHeartbeat } from "@/lib/heartbeat";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { processPublishQueue } from "@/lib/social/publish";

export const maxDuration = 300;

// Publishes posts whose scheduled time has arrived to their connected accounts.
// Called on a schedule by the publisher workflow.
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  await recordHeartbeat(createAdminClient(), "publish", request);
  const results = await processPublishQueue(3);
  return NextResponse.json({ ran_at: new Date().toISOString(), ...results });
}
