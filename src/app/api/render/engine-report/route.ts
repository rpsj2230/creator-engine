import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { saveVoiceReport } from "@/lib/media/voice-report";
import { parseEngines } from "@/lib/media/voice-report-core";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 30;

// The worker reports here after checking that each of its voice engines can
// record (the System check page starts that check). Only the outcome is
// stored: which engines recorded, and whether the owner's own voice is set up.
export async function POST(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  let body: { engines?: unknown };
  try {
    body = (await request.json()) as { engines?: unknown };
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const engines = parseEngines(body.engines);
  if (Object.keys(engines).length === 0) return NextResponse.json({ error: "No engine results" }, { status: 400 });
  await saveVoiceReport(createAdminClient(), engines);
  return NextResponse.json({ ok: true, engines: Object.keys(engines).length });
}
