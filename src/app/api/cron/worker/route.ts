import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { adminConfigured } from "@/lib/supabase/admin";
import { processQueue } from "@/lib/content/queue";

export const maxDuration = 300;

// Runs due generation jobs. Called every fifteen minutes by the scheduled workflow.
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  const results = await processQueue(2);
  return NextResponse.json({ ran_at: new Date().toISOString(), results });
}
