import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { waitingVoiceovers } from "@/lib/media/voice-queue";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 30;

// How many voiceovers wait for the worker's built-in voice. The worker asks
// this first, so it only installs the voice when there is something to record.
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  const waiting = await waitingVoiceovers(createAdminClient(), 20);
  return NextResponse.json({ waiting: waiting.length });
}
