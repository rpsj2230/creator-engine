import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { recordHeartbeat } from "@/lib/heartbeat";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { probeIfDue } from "@/lib/ai/probe";
import { dueJobs, processQueue, WRITE_AT_ONCE } from "@/lib/content/queue";
import { kickApp } from "@/lib/worker-dispatch";
import { dueUpkeep, shouldContinue, type UpkeepTask } from "@/lib/upkeep-core";
import { readUpkeep, saveUpkeep } from "@/lib/upkeep";
import { cpuStage } from "@/lib/cpu-guard";
import { backgroundWritingAllowed, CPU_STAGE, upkeepFactor } from "@/lib/cpu-guard-core";

export const maxDuration = 300;

// Runs due generation jobs, then the upkeep that is due (upkeep-core.ts: each
// piece at its own interval, not on every call, to keep the computing time
// small). Called by the database timer when writing is due, and every half
// hour for upkeep. "?chain=n": a run that continues the writing at once.
// In the CPU guard's slow mode (70% of Vercel's monthly allowance) the upkeep
// runs three times less often, and the writing, the other AI work and the
// TeraBox archive wait; from 80% the timer does not call this route at all.
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  await recordHeartbeat(createAdminClient(), "worker", request);
  const started = Date.now();
  const chain = Math.max(0, Math.min(9, Number(request.nextUrl.searchParams.get("chain")) || 0));
  const stage = await cpuStage();
  // Writing the owner has just asked for goes ahead in slow mode; planned
  // background writing waits.
  const asked = request.nextUrl.searchParams.get("asked") === "1";
  const writing = backgroundWritingAllowed(stage) || (asked && stage < CPU_STAGE.stop);
  // A chained run only writes; the upkeep waits for the timer's own runs.
  const upkeepRecord = chain > 0 ? null : await readUpkeep(createAdminClient()).catch(() => null);
  const due = upkeepRecord ? dueUpkeep(upkeepRecord.log, new Date(), undefined, upkeepFactor(stage)) : new Set<UpkeepTask>();
  const ran: UpkeepTask[] = [];
  const when = (task: UpkeepTask, cutoff: number): boolean => {
    if (!due.has(task) || Date.now() >= started + cutoff) return false;
    ran.push(task);
    return true;
  };
  // AI work and the archive wait in slow mode (not marked as run, so they
  // run once the month resets).
  const whenWriting = (task: UpkeepTask, cutoff: number): boolean => backgroundWritingAllowed(stage) && when(task, cutoff);
  // Twice a day every switched-on model is asked a one-word question first,
  // so the router knows which ones answer before it hands them real work.
  let probe = null;
  try {
    if (backgroundWritingAllowed(stage)) probe = await probeIfDue(createAdminClient());
  } catch {
    // Only a refresh of what the router knows; the work goes on without it.
  }
  // The job is cut off at 300 seconds; work under way must be saved before then.
  // Several posts at once; when posts are still due afterwards, the next run
  // starts straight away instead of waiting for the timer.
  const results = writing ? await processQueue(WRITE_AT_ONCE * 3, started + 255_000, { atOnce: WRITE_AT_ONCE }) : [];
  // Time left over drafts suggested answers for the owner's open questions,
  // so they can review and confirm instead of typing from scratch.
  // Never an empty posting time: plan ahead, stock the reserve shelf, fill
  // close gaps from it (at most every 30 minutes).
  // Every post waiting for approval or a schedule gets its video and slides:
  // a post approved straight from "Fix and approve", or whose voiceover or
  // video failed, is started again by itself (a few times at most).
  let built = null;
  if (when("media", 240_000)) {
    try {
      const { buildMissingMedia } = await import("@/lib/media/build-missing");
      built = await buildMissingMedia(createAdminClient(), { limit: 8 });
    } catch {
      // Tried again on the next pass.
    }
  }
  let kept = 0;
  if (when("keeper", 150_000)) {
    try {
      const { keepAllSlots } = await import("@/lib/content/keeper");
      kept = await keepAllSlots(createAdminClient(), started + 230_000);
    } catch {
      // The keeper runs again on the next pass.
    }
  }
  // Hindi versions of the best English posts, as many a week as Settings say.
  let hindi: string[] = [];
  if (whenWriting("hindi", 200_000)) {
    try {
      const { keepHindiVersions } = await import("@/lib/content/hindi-versions");
      hindi = await keepHindiVersions(createAdminClient());
    } catch {
      // Tried again on the next pass.
    }
  }
  // One long YouTube video a week: a deep dive on the best recent Short.
  let long: string[] = [];
  if (whenWriting("long", 200_000)) {
    try {
      const { keepLongVideos } = await import("@/lib/content/long-videos");
      long = await keepLongVideos(createAdminClient());
    } catch {
      // Tried again on the next pass.
    }
  }
  // A launched course: its trailer, then each episode on its date, written
  // ahead for the owner to approve.
  let course: string[] = [];
  if (whenWriting("course", 210_000)) {
    try {
      const { keepCourses } = await import("@/lib/content/long-videos");
      course = await keepCourses(createAdminClient());
    } catch {
      // Tried again on the next pass.
    }
  }
  // Each course episode's build-along page (steps, code, questions), once
  // it has a script, and again when the script changes.
  let companions = 0;
  if (whenWriting("companions", 200_000)) {
    try {
      const { keepCourseCompanions } = await import("@/lib/content/course-companion");
      companions = await keepCourseCompanions(createAdminClient(), started + 260_000);
    } catch {
      // Tried again on the next pass.
    }
  }
  let suggested = null;
  if (whenWriting("questions", 190_000)) {
    try {
      const { fillMissingSuggestions } = await import("@/lib/content/owner-questions");
      suggested = await fillMissingSuggestions(createAdminClient(), { limit: 24, deadline: started + 250_000, atOnce: 4 });
      // New or edited Personal knowledge facts get their topic tags.
      if (Date.now() < started + 220_000) {
        const { tagUntaggedFacts } = await import("@/lib/knowledge/tagging");
        await tagUntaggedFacts(createAdminClient(), { limit: 80, deadline: started + 260_000 }).catch(() => null);
      }
      // Meaning fingerprints for facts that have none (where meaning search is in use).
      if (Date.now() < started + 210_000) {
        const { embedFacts } = await import("@/lib/knowledge/vectors");
        await embedFacts(createAdminClient(), { deadline: started + 250_000 }).catch(() => null);
      }
      // Possible duplicate facts are proposed (never merged) once 20 new ones
      // have arrived; the owner merges them on Personal knowledge.
      if (Date.now() < started + 200_000) {
        const { suggestIfGrown } = await import("@/lib/knowledge/merge");
        const admin = createAdminClient();
        const { data: owners } = await admin.from("brands").select("id, created_by");
        for (const b of (owners ?? []) as { id: string; created_by: string }[]) await suggestIfGrown(admin, b.id, b.created_by, started + 265_000).catch(() => false);
      }
      // "Answer once" groups, worked out again only when the waiting questions changed.
      if (Date.now() < started + 230_000) {
        const { refreshCommonQuestions } = await import("@/lib/content/owner-questions");
        const admin = createAdminClient();
        const { data: brandRows } = await admin.from("brands").select("id, created_by");
        for (const b of (brandRows ?? []) as { id: string; created_by: string }[]) await refreshCommonQuestions(admin, b.id, b.created_by).catch(() => null);
      }
    } catch {
      // Suggestions are a convenience; the writing above is what matters.
    }
  }
  // Alerts: posts due soon and not approved, and (every few hours) missing
  // details, failed videos, the storage limit and the backup. Then the new
  // alerts are pushed to the owner's devices.
  let alerts = 0;
  let pushed = 0;
  if (when("alerts", 270_000)) {
    try {
      const { sweepAlerts } = await import("@/lib/alerts-server");
      alerts = await sweepAlerts(createAdminClient(), started + 275_000);
      const { pushNewAlerts } = await import("@/lib/push-server");
      pushed = await pushNewAlerts(createAdminClient());
    } catch (error) {
      console.error(`alerts: ${error instanceof Error ? error.message : "failed"}`);
    }
  }
  // The automatic storage clean-up, for owners who switched it on (every 6 hours).
  let freed = 0;
  if (when("cleanup", 240_000)) {
    try {
      const { cleanupSweep } = await import("@/lib/storage/cleanup");
      freed = await cleanupSweep(createAdminClient(), started + 280_000);
    } catch (error) {
      console.error(`clean-up: ${error instanceof Error ? error.message : "failed"}`);
    }
  }
  // The presenter's drop folder in Supabase Storage (files the owner put
  // there while the app was down): moved to the brand's usual storage, and
  // the folder emptied on a later run.
  let inbox = null;
  if (when("inbox", 240_000)) {
    try {
      const { presenterInboxSweep } = await import("@/lib/storage/presenter-inbox");
      inbox = await presenterInboxSweep(createAdminClient(), started + 270_000);
      for (const line of inbox.failed) console.error(`presenter folder: ${line}`);
    } catch (error) {
      console.error(`presenter folder: ${error instanceof Error ? error.message : "failed"}`);
    }
  }
  // The TeraBox archive: published videos due to move, and a health check
  // every few hours (an expired login raises an alert even with nothing to move).
  let archived = 0;
  if (whenWriting("archive", 230_000)) {
    try {
      const { archiveSweep } = await import("@/lib/storage/archive");
      archived = (await archiveSweep(createAdminClient(), started + 285_000)).moved;
    } catch (error) {
      console.error(`archive: ${error instanceof Error ? error.message : "failed"}`);
    }
  }
  if (upkeepRecord) await saveUpkeep(createAdminClient(), upkeepRecord, ran).catch(() => undefined);
  // More posts due after real progress: the writing continues at once, for a
  // few runs at most; anything else waits for the timer.
  let continued = false;
  if (results.some((r) => r.outcome === "done")) {
    const stillDue = await dueJobs(createAdminClient(), 1);
    if (shouldContinue(results.map((r) => r.outcome), stillDue.length, chain)) continued = await kickApp(`/api/cron/worker?chain=${chain + 1}`);
  }
  return NextResponse.json({ ran_at: new Date().toISOString(), chain, cpu_stage: stage, upkeep: ran, results, probe, suggested, kept, built, hindi, long, course, companions, alerts, pushed, freed, inbox, archived, continued });
}
