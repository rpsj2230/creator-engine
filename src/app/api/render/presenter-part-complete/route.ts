import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { completePart, type PartReport } from "@/lib/media/presenter-lipsync";
import { gpuWorker, touchGpuRun } from "@/lib/media/presenter-gpu";

export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The presenter workflow reports a lip-sync part here: the file is recorded
// (marked as the presenter's, never offered as a scene picture). When it was
// the last part, the render worker is started to make the video. A graphics
// card's worker reports with its own key, only for parts its run holds.
export async function POST(request: NextRequest) {
  const cron = cronAuthorized(request);
  const gpu = cron ? null : gpuWorker(request);
  if (!cron && !gpu) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  let body: PartReport;
  try {
    body = (await request.json()) as PartReport;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!body?.lipsyncId || !UUID.test(body.lipsyncId) || !Number.isInteger(body.part) || body.part < 0) return NextResponse.json({ error: "Missing lipsyncId or part" }, { status: 400 });
  try {
    const admin = createAdminClient();
    const result = await completePart(admin, body, gpu?.runId ?? null);
    if (gpu) await touchGpuRun(admin, gpu.runId, body.ok === true && !result.stale);
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not record the part." }, { status: 200 });
  }
}
