import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { recordHeartbeat } from "@/lib/heartbeat";
import { waitingFootage } from "@/lib/media/footage-queue";
import { presenterSafetyNet } from "@/lib/media/presenter-lipsync";
import { isWaitingForPictures } from "@/lib/media/pictures";
import { waitingVideos } from "@/lib/media/video-queue";
import { waitingVoiceovers } from "@/lib/media/voice-queue";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { startRenderWorker } from "@/lib/worker-dispatch";

export const maxDuration = 30;

// A safety net, called by the database timer every few minutes: if a
// voiceover, a video or a set of slide images is waiting, make sure the render
// worker is started; if lip-sync parts, looks or photos of the owner wait,
// the presenter workflow.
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
  const [videoRows, slides] = await Promise.all([
    // Videos that can be built now. One waiting for the free picture allowance
    // is not counted until it has renewed, so it does not start a run every
    // few minutes all day; once renewed it is counted however long it waited.
    waitingVideos(admin, 60),
    // Before migration 0025 this errors and simply counts as nothing waiting.
    admin.from("content_items").select("id", { head: true, count: "exact" }).eq("slides_status", "pending").gte("updated_at", since),
  ]);
  const videos = videoRows.filter((row) => row.updated_at >= since || isWaitingForPictures(row.render_error)).length;
  const voices = (await waitingVoiceovers(admin, 20)).length;
  const footage = (await waitingFootage(admin, 20)).length;
  const waiting = { voices, footage, videos, slides: slides.count ?? 0 };
  // The presenter's own workflow, apart from the render worker. Its failure
  // never stops the render worker's start.
  const presenter = await presenterSafetyNet(admin).catch((error: unknown) => ({ started: false, reason: error instanceof Error ? error.message : "Could not check the presenter's work." }));
  if (waiting.voices + waiting.footage + waiting.videos + waiting.slides === 0) return NextResponse.json({ waiting, started: false, presenter });
  const result = await startRenderWorker();
  // GitHub refusing to start the video maker is told to the owner (Needs me
  // and a push alert), and the alert goes once a run is started again.
  try {
    const { raiseAlert, clearAlert } = await import("@/lib/alerts-server");
    const { ALERT_KEYS } = await import("@/lib/alerts");
    const { data: brands } = await admin.from("brands").select("id");
    for (const brand of (brands ?? []) as { id: string }[]) {
      if (result.refused) {
        const count = waiting.voices + waiting.videos + waiting.slides;
        await raiseAlert(admin, brand.id, {
          key: ALERT_KEYS.githubRefused,
          title: `${ALERT_KEYS.githubRefused} GitHub refused to start the video maker (${count} waiting)`,
          body: "GitHub says: “The job was not started because recent account payments have failed or your spending limit needs to be increased.” On a private repository this means the account's free Actions minutes for the month are used up (they are shared by all your private repositories). Fix: GitHub → Settings → Billing and plans → see the minutes used and when they renew; or make the repository public again (unlimited free minutes), or allow a small spending limit. Videos are made by themselves once GitHub starts the runs again.",
          link: "/system-check",
          severity: "warning",
          everyHours: 12,
        });
      } else if (result.started && result.refused === false) {
        await clearAlert(admin, brand.id, ALERT_KEYS.githubRefused);
      }
    }
  } catch {
    // The alert is a courtesy; the dispatch result stands.
  }
  return NextResponse.json({ waiting, ...result, presenter });
}
