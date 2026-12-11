import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { LIPSYNC_WORKERS } from "@/lib/media/presenter-core";
import { giveUpStale, lipsyncWaiting, looksWaiting } from "@/lib/media/presenter-lipsync";

export const maxDuration = 30;

// What waits for the presenter workflow (presenter.yml): looks and photos (for
// covers) to prepare, and lip-sync parts to make. `looks` counts the jobs
// they need: one per look waiting (so looks are prepared side by side) and
// one for a brand's photos (prepareJobs).
// The workflow asks this first and starts as many jobs side by side as there
// is work for (at most LIPSYNC_WORKERS, which the workflow also caps); each
// job then takes one piece after another from presenter-claim. A lip-sync
// left unfinished far too long is given up here (the video is made without
// it).
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  const admin = createAdminClient();
  await giveUpStale(admin).catch(() => 0);
  const looks = await looksWaiting(admin);
  const { parts } = await lipsyncWaiting(admin);
  const workers = Math.min(LIPSYNC_WORKERS, parts + looks);
  return NextResponse.json({ looks, parts, workers });
}
