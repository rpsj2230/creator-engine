import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { waitingFootage } from "@/lib/media/footage-queue";
import { waitingVoiceovers } from "@/lib/media/voice-queue";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 30;

// How many voiceovers wait for the worker's built-in voice, and how many posts
// wait to be edited from footage. The worker asks this first, so it only
// installs the voice or the speech recognition when there is work for it.
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  const admin = createAdminClient();
  const [waiting, footage] = await Promise.all([waitingVoiceovers(admin, 20), waitingFootage(admin, 20)]);
  return NextResponse.json({ waiting: waiting.length, footage: footage.length });
}
