import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { recordHeartbeat } from "@/lib/heartbeat";
import { waitingFootage } from "@/lib/media/footage-queue";
import { waitingVoiceovers } from "@/lib/media/voice-queue";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { startRenderWorker } from "@/lib/worker-dispatch";

export const maxDuration = 30;

// A safety net, called by the database timer every few minutes: if a
// voiceover, a video or a set of slide images is waiting, make sure the render
// worker is started.
// Work is normally started the moment it is queued; this catches anything that
// was missed (for example while GitHub was unreachable).
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  await recordHeartbeat(createAdminClient(), "dispatch", request);
  const admin = createAdminClient();

  // Only fresh work is chased. Something that has waited a whole day has a
  // problem a restart will not fix, and must not start a run every few minutes.
  const since = new Date(Date.now() - 24 * 3_600_000).toISOString();
  const [videos, slides] = await Promise.all([
    admin.from("content_items").select("id", { head: true, count: "exact" }).eq("render_status", "voiced").not("voiceover_asset_id", "is", null).gte("updated_at", since),
    // Before migration 0025 this errors and simply counts as nothing waiting.
    admin.from("content_items").select("id", { head: true, count: "exact" }).eq("slides_status", "pending").gte("updated_at", since),
  ]);
  const voices = (await waitingVoiceovers(admin, 20)).length;
  const footage = (await waitingFootage(admin, 20)).length;
  const waiting = { voices, footage, videos: videos.count ?? 0, slides: slides.count ?? 0 };
  if (waiting.voices + waiting.footage + waiting.videos + waiting.slides === 0) return NextResponse.json({ waiting, started: false });
  const result = await startRenderWorker();
  return NextResponse.json({ waiting, ...result });
}
